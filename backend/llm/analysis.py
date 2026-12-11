import json
import re
from backend.config.settings import Settings
from typing import Dict, Any, List
from langchain_core.runnables import RunnableLambda, RunnableParallel

from backend.llm.chains import build_extraction_chain
from backend.llm.prompts import (
    COMBINED_REPORT_PROMPT,
    ACTION_ITEMS_EXTRACTION_PROMPT,
    ACTION_ITEMS_CLEANUP_PROMPT,
    KEY_DECISIONS_EXTRACTION_PROMPT,
    KEY_DECISIONS_CLEANUP_PROMPT,
    OPEN_QUESTIONS_EXTRACTION_PROMPT,
    OPEN_QUESTIONS_CLEANUP_PROMPT,
)
from backend.llm.summary import generate_summary, generate_title, split_transcript_for_summary
from backend.models.meeting import MeetingAnalysis, SectionResult, SectionStatus
from backend.models.api import APIResponse
from backend.shared.logger import get_logger

logger = get_logger("voxa.analysis")

def is_empty_or_negative(text: str) -> bool:
    cleaned = text.strip().lower()
    if not cleaned:
        return True
    bare = cleaned.rstrip(".!?:;")
    if bare in ("none", "n/a", "na", "not applicable", "nothing", "nothing found"):
        return True
    negative_phrases = (
        "no action items found",
        "no key decisions found",
        "no open questions found",
        "no decisions found",
        "no questions found",
        "no action items",
        "no key decisions",
        "no open questions",
        "no decisions",
        "no questions",
    )
    return any(cleaned.startswith(phrase) or bare == phrase for phrase in negative_phrases)


def _is_empty_or_negative(text: str) -> bool:
    return is_empty_or_negative(text)

def extract_with_map_reduce(transcript: str, extraction_prompt: str, cleanup_prompt: str) -> str:
    if not transcript or not transcript.strip():
        return ""

    chunks = split_transcript_for_summary(transcript)
    if not chunks:
        return ""

    extraction_chain = build_extraction_chain(extraction_prompt, temperature=0.2)
    valid_partial_results: List[str] = []

    for i, chunk in enumerate(chunks):
        res = extraction_chain.invoke(chunk)
        if res and res.strip() and not _is_empty_or_negative(res):
            valid_partial_results.append(res.strip())

    if not valid_partial_results:
        return ""

    if len(chunks) == 1 or len(valid_partial_results) == 1:
        return valid_partial_results[0]

    combined_results = "\n\n".join(valid_partial_results)
    cleanup_chain = build_extraction_chain(cleanup_prompt, temperature=0.2)
    cleanup_res = cleanup_chain.invoke(combined_results)
    return cleanup_res.strip() if cleanup_res else ""

def safe_run_section(func, transcript: str) -> SectionResult:
    try:
        raw_res = func(transcript)
        if not raw_res or _is_empty_or_negative(raw_res):
            return SectionResult.empty()
        return SectionResult.ok(raw_res)
    except Exception as e:
        logger.error("Section extraction failed: %s", e)
        return SectionResult.fail(e, provider=Settings.LLM_PROVIDER, model_name=Settings.LLM_MODEL)

def _parse_json_report(raw: str) -> Dict[str, str]:
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    parsed = json.loads(text)
    if not isinstance(parsed, dict):
        raise ValueError("Combined report output is not a JSON object.")
    return {
        key: str(parsed.get(key) or "").strip()
        for key in ("title", "summary", "key_decisions", "action_items", "questions")
    }


def _try_single_call_analysis(transcript: str, on_progress=None) -> Dict[str, Any] | None:
    chunks = split_transcript_for_summary(transcript)
    if len(chunks) != 1:
        return None
    if on_progress:
        on_progress("understanding", "Analyzing transcript", "Generating summary, decisions, action items, and questions in a single free-tier pass.")
    try:
        chain = build_extraction_chain(COMBINED_REPORT_PROMPT, temperature=0.2)
        raw = chain.invoke(chunks[0])
    except Exception as e:
        logger.error("Single-call analysis failed: %s", e)
        failure = SectionResult.fail(e, provider=Settings.LLM_PROVIDER, model_name=Settings.LLM_MODEL)
        return {
            "title": "Untitled Analysis",
            "summary": failure,
            "action_items": failure,
            "key_decisions": failure,
            "questions": failure,
        }
    try:
        fields = _parse_json_report(raw)
    except Exception as parse_err:
        logger.warning("Single-call JSON parse failed (%s); falling back to per-section extraction.", parse_err)
        return None

    def to_section(val: str) -> SectionResult:
        if is_empty_or_negative(val):
            return SectionResult.empty()
        return SectionResult.ok(val)

    return {
        "title": fields["title"] or "Untitled Analysis",
        "summary": to_section(fields["summary"]),
        "action_items": to_section(fields["action_items"]),
        "key_decisions": to_section(fields["key_decisions"]),
        "questions": to_section(fields["questions"]),
    }


def run_parallel_analysis(transcript: str, on_progress=None) -> Dict[str, Any]:
    single_call = _try_single_call_analysis(transcript, on_progress=on_progress)
    if single_call is not None:
        return single_call

    def section(func, text, label):
        if on_progress:
            on_progress("understanding", f"Generating {label}", "Transcription is complete. Waiting for the analysis service to return this section.")
        return safe_run_section(func, text)

    def safe_title(t: str) -> str:
        if on_progress:
            on_progress("understanding", "Generating report title", "Report sections have finished. Waiting for a title from the analysis service.")
        try:
            return generate_title(t) or "Untitled Analysis"
        except Exception:
            return "Untitled Analysis"

    parallel_pipeline = RunnableParallel(
        summary=RunnableLambda(lambda t: section(generate_summary, t, "summary")),
        action_items=RunnableLambda(
            lambda t: section(
                lambda text: extract_with_map_reduce(
                    text, ACTION_ITEMS_EXTRACTION_PROMPT, ACTION_ITEMS_CLEANUP_PROMPT
                ),
                t, "action items",
            )
        ),
        key_decisions=RunnableLambda(
            lambda t: section(
                lambda text: extract_with_map_reduce(
                    text, KEY_DECISIONS_EXTRACTION_PROMPT, KEY_DECISIONS_CLEANUP_PROMPT
                ),
                t, "key decisions",
            )
        ),
        questions=RunnableLambda(
            lambda t: section(
                lambda text: extract_with_map_reduce(
                    text, OPEN_QUESTIONS_EXTRACTION_PROMPT, OPEN_QUESTIONS_CLEANUP_PROMPT
                ),
                t, "open questions",
            )
        ),
        title=RunnableLambda(safe_title),
    )
    return parallel_pipeline.invoke(transcript, config={"max_concurrency": 1})

def process_transcript_api(transcript: str, on_progress=None) -> Dict[str, Any]:
    try:
        if not transcript or not transcript.strip():
            return APIResponse[MeetingAnalysis].fail(
                message="Transcript text is empty or invalid.",
                error_type="ValueError"
            ).model_dump()

        raw_data = run_parallel_analysis(transcript, on_progress)

        analysis = MeetingAnalysis(
            title=raw_data.get("title", "Untitled Analysis"),
            summary=raw_data.get("summary", SectionResult.empty()),
            action_items=raw_data.get("action_items", SectionResult.empty()),
            key_decisions=raw_data.get("key_decisions", SectionResult.empty()),
            questions=raw_data.get("questions", SectionResult.empty()),
        )

        return APIResponse[MeetingAnalysis].ok(analysis).model_dump()
    except Exception as e:
        logger.exception("Error processing transcript in API pipeline")
        return APIResponse[MeetingAnalysis].fail(
            message=str(e),
            error_type=type(e).__name__
        ).model_dump()
