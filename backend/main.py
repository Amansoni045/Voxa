import asyncio
import os
import tempfile
import uuid
from contextlib import aclosing, asynccontextmanager
from typing import Any, Optional

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from backend.audio.pipeline import process_meeting
from backend.audio.youtube_analysis import process_youtube_url
from backend.config.settings import Settings
from backend.llm.analysis import process_transcript_api
from backend.llm.chat import answer_question
from backend.reports import router as reports_router
from backend.shared.cleanup import cleanup_files, purge_old_temporary_files
from backend.shared.errors import public_processing_error
from backend.shared.ffmpeg_utils import is_ffmpeg_available
from backend.shared.logger import get_logger
from backend.streaming import (
    format_sse,
    run_blocking,
    stream_processing,
    with_heartbeats,
)

logger = get_logger("voxa.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        from backend.config.constants import DOWNLOAD_DIR

        purge_old_temporary_files(DOWNLOAD_DIR, max_age_seconds=1800)
    except Exception as error:
        logger.warning("Startup disk purge error: %s", error)
    yield


app = FastAPI(title="Voxa V2 API", version="2.0.0", lifespan=lifespan)
app.include_router(reports_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=Settings.CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


class URLAnalyzeRequest(BaseModel):
    url: str


class RetryTranscriptRequest(BaseModel):
    transcript: str


class ChatRequest(BaseModel):
    meeting_id: Optional[str] = None
    content_id: Optional[str] = None
    question: str
    transcript: str = ""


def format_section_response(val: Any) -> dict:
    if isinstance(val, dict) and "status" in val:
        return val
    if not val or ("No " in str(val) and " found." in str(val)):
        return {"status": "EMPTY"}
    return {"status": "SUCCESS", "content": str(val)}


def report_sections(data: dict) -> dict:
    keys = ("summary", "key_decisions", "action_items", "questions")
    return {key: format_section_response(data.get(key)) for key in keys}


def format_analysis_payload(res: dict, source_type: str, title_default: str, extra_meta: dict = None) -> dict:
    analysis = res.get("analysis", {})
    data = analysis.get("data", {}) if isinstance(analysis, dict) else {}

    meta = {
        **res.get("metadata", {}),
        "duration_seconds": res.get("metadata", {}).get("duration_seconds"),
        "generation_timestamp": data.get("generation_timestamp"),
    }
    if extra_meta:
        meta.update(extra_meta)

    return {
        "id": f"content-{uuid.uuid4().hex[:8]}",
        "title": data.get("title") or title_default,
        "sourceType": source_type,
        **report_sections(data),
        "transcript": res.get("transcript") or "",
        "metadata": meta,
    }


# Keep CPU/memory use bounded; reject excess work instead of accumulating uploads.
_job_slot = asyncio.Semaphore(1)


async def require_model():
    errors = Settings.configuration_errors(include_transcription=False)
    if errors:
        raise HTTPException(status_code=503, detail="; ".join(errors))


async def media_slot():
    errors = Settings.configuration_errors()
    if errors:
        raise HTTPException(status_code=503, detail="; ".join(errors))
    if not is_ffmpeg_available():
        raise HTTPException(
            status_code=500, detail="FFmpeg binary is unavailable on the backend system path."
        )
    if _job_slot.locked():
        raise HTTPException(
            status_code=503,
            detail="Another recording is processing. Please retry shortly.",
            headers={"Retry-After": "15"},
        )
    await _job_slot.acquire()
    try:
        yield
    finally:
        _job_slot.release()


async def save_upload(file, directory):
    path = os.path.join(directory, os.path.basename(file.filename or "recording.mp3"))
    size = 0
    try:
        with open(path, "wb") as target:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > Settings.MAX_UPLOAD_MB * 1024 * 1024:
                    raise HTTPException(
                        status_code=413, detail=f"Maximum upload size is {Settings.MAX_UPLOAD_MB} MB"
                    )
                target.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="The uploaded file is empty")
        return path
    except BaseException:
        cleanup_files([directory])
        raise
    finally:
        await file.close()


@app.get("/")
@app.get("/health")
def health_check():
    return {"status": "ok", "service": "Voxa V2 API", "version": "2.0.0"}


@app.get("/ready")
def readiness_check():
    errors = Settings.configuration_errors()
    if not is_ffmpeg_available():
        errors.append("FFmpeg is unavailable")
    return JSONResponse(
        status_code=503 if errors else 200,
        content={
            "status": "not_ready" if errors else "ready",
            "llm_provider": Settings.LLM_PROVIDER,
            "model": Settings.LLM_MODEL,
            "transcription_provider": Settings.TRANSCRIPTION_PROVIDER,
            "errors": errors,
            "youtube_provider": "gemini" if Settings.GEMINI_API_KEY else "download",
        },
    )


async def uploaded_recording(file: UploadFile = File(...)):
    # FastAPI keeps this dependency alive until the response has finished streaming.
    with tempfile.TemporaryDirectory(prefix="voxa_upload_") as directory:
        yield await save_upload(file, directory)


def require_url(req: URLAnalyzeRequest):
    if not req.url:
        raise HTTPException(status_code=400, detail="URL is required")
    return req.url


async def analyze(source: str, *, youtube=False, stream=False):
    if youtube:
        processor = process_youtube_url
        source_type = "youtube"
        title = "Media Link Analysis" if stream else "YouTube Video Analysis"
        metadata = {"originalUrl": source}
        error_message = "We couldn't download or analyze this URL."
    else:
        processor = process_meeting
        source_type = "recording"
        title = os.path.basename(source)
        metadata = {}
        error_message = "We couldn't finish analyzing this file."

    if not stream:
        try:
            result = await run_blocking(processor, source)
            return format_analysis_payload(result, source_type, title, metadata)
        except Exception as error:
            logger.exception("Analysis failed")
            raise HTTPException(status_code=500, detail=public_processing_error(error)) from error

    async def events():
        try:
            async with aclosing(stream_processing(source, processor)) as updates:
                async for event, data in updates:
                    if event == "progress":
                        yield format_sse(event, data)
                    else:
                        yield format_sse(
                            "result", format_analysis_payload(data, source_type, title, metadata)
                        )
        except Exception as error:
            logger.exception("Streaming analysis failed")
            yield format_sse(
                "error",
                {
                    "stage": "preparing" if youtube else "processing",
                    "message": error_message,
                    "detail": public_processing_error(error),
                },
            )

    return StreamingResponse(
        with_heartbeats(events()),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/analyze", dependencies=[Depends(media_slot)])
async def analyze_file(path: str = Depends(uploaded_recording)):
    return await analyze(path)


@app.post("/analyze/stream", dependencies=[Depends(media_slot)])
async def analyze_file_stream(path: str = Depends(uploaded_recording)):
    return await analyze(path, stream=True)


@app.post("/analyze-url", dependencies=[Depends(media_slot)])
async def analyze_url(url: str = Depends(require_url)):
    return await analyze(url, youtube=True)


@app.post("/analyze-url/stream", dependencies=[Depends(media_slot)])
async def analyze_url_stream(url: str = Depends(require_url)):
    return await analyze(url, youtube=True, stream=True)


@app.post("/analyze-transcript", dependencies=[Depends(require_model)])
async def retry_transcript(req: RetryTranscriptRequest):
    """
    Re-run LLM extraction on an existing transcript (Retry failed sections without re-transcribing audio).
    """
    if not req.transcript:
        raise HTTPException(status_code=400, detail="Transcript is required")

    res_api = await run_blocking(process_transcript_api, req.transcript)
    if res_api.get("success") is False:
        raise HTTPException(
            status_code=503, detail=(res_api.get("error") or {}).get("message", "Transcript analysis failed.")
        )
    data = res_api.get("data", {}) if isinstance(res_api, dict) else {}

    return report_sections(data)


@app.post("/chat", dependencies=[Depends(require_model)])
async def chat_question(req: ChatRequest):
    """
    Q&A endpoint for questioning content.
    """
    if not req.question:
        raise HTTPException(status_code=400, detail="Question is required")

    if not req.transcript.strip():
        raise HTTPException(status_code=400, detail="A transcript is required to answer questions")
    try:
        answer = await run_blocking(answer_question, req.transcript, req.question)
        return {"answer": answer}
    except Exception as error:
        logger.exception("Chat provider failed")
        raise HTTPException(status_code=503, detail=public_processing_error(error)) from error
