import wave
from backend.config.settings import Settings
from backend.audio.chunking import process_audio_input
from backend.audio.transcription import transcribe_all
from backend.llm.analysis import process_transcript_api
from backend.shared.cleanup import cleanup_files
from backend.shared.logger import get_logger

logger = get_logger("voxa.app")

def emit_progress(on_progress, stage: str, message: str, detail: str = "", metadata=None):
    if not on_progress:
        return
    if metadata:
        try:
            on_progress(stage, message, detail, metadata)
            return
        except TypeError:
            pass
    on_progress(stage, message, detail)


def process_meeting(source: str, language: str = "auto", on_progress=None):
    """
    Process meeting audio file or URL end-to-end.
    Guarantees every temporary chunk file and intermediate WAV file is cleaned up
    in a finally block, even if transcription, Whisper, or LLM analysis fails.
    """
    report = on_progress or (lambda *args: None)
    chunks = []
    intermediates = []
    try:
        report("preparing", "Preparing audio", "The server is converting and splitting the uploaded recording.")
        chunks, intermediates = process_audio_input(source)
        duration = 0
        for chunk in chunks:
            with wave.open(chunk, "rb") as audio:
                duration += audio.getnframes() / audio.getframerate()
        emit_progress(on_progress, "transcribing", "Transcribing speech", f"Audio prepared: {duration:.0f} seconds in {len(chunks)} chunk(s). Sending audio to the transcription service.", {"duration_seconds": round(duration)})
        transcript = transcribe_all(chunks, language=language)
        if not transcript.strip():
            raise RuntimeError("No speech could be transcribed from this recording.")
        report("understanding", "Analyzing the transcript", "Transcription finished. Generating summary, decisions, action items, and questions.")
        analysis_result = process_transcript_api(transcript, on_progress=report)
        if analysis_result.get("success") is False:
            raise RuntimeError((analysis_result.get("error") or {}).get("message", "Transcript analysis failed"))
        sections = [analysis_result.get("data", {}).get(key, {}) for key in ("summary", "key_decisions", "action_items", "questions")]
        if all(section.get("status") == "FAILED" for section in sections):
            codes = {(section.get("developer_details") or {}).get("code") for section in sections}
            reasons = [section.get("reason") or "" for section in sections]
            if 429 in codes:
                raise RuntimeError("The model provider's rate limit or free quota was reached. Please wait before retrying.")
            if codes.intersection({401, 403}):
                raise RuntimeError("The model provider rejected the backend API key or model permissions. The site owner needs to update the backend configuration.")
            if 404 in codes or any("outdated" in r.lower() or "unavailable" in r.lower() for r in reasons):
                raise RuntimeError(f"The configured {Settings.LLM_PROVIDER} model ({Settings.LLM_MODEL}) is outdated, unsupported, or unavailable. Update LLM_MODEL in the backend configuration.")
            raise RuntimeError("Transcription finished, but the model provider could not generate any report sections. Please try again shortly.")
        report("generating_report", "Assembling the report", "Analysis calls have finished. Preparing results, including any section errors.")
        return {
            "metadata": {"duration_seconds": duration},
            "transcript": transcript,
            "analysis": analysis_result
        }
    finally:
        logger.info("Executing guaranteed cleanup of %d chunks and %d intermediate files.", len(chunks), len(intermediates))
        cleanup_files(chunks + intermediates)
