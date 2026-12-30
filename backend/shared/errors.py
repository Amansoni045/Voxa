import re
import subprocess

from backend.audio.youtube import MediaDownloadError
from backend.config.settings import Settings

_MODEL_ERROR_KEYWORDS = (
    "decommission",
    "deprecated",
    "outdated",
    "retired",
    "model_not_found",
    "model_decommissioned",
    "invalid model",
    "unknown model",
    "does not exist",
    "not supported for generatecontent",
    "no longer supported",
)


def sanitize_provider_detail(text: str, limit: int = 180) -> str:
    cleaned = re.sub(r"https?://\S+", "", str(text or "")).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if len(cleaned) > limit:
        cleaned = cleaned[: limit - 3].rstrip() + "..."
    return cleaned


def is_model_unavailable_error(code: int | None, message: str) -> bool:
    lower = (message or "").lower()
    if code == 404:
        return True
    if any(kw in lower for kw in _MODEL_ERROR_KEYWORDS):
        return True
    if "model" in lower and ("not found" in lower or "unavailable" in lower or "unsupported" in lower):
        return True
    return False


def classify_provider_error(error: Exception, model_name: str = "", provider: str = "") -> str | None:
    cause = error
    seen = set()
    while cause and id(cause) not in seen:
        seen.add(id(cause))
        code = getattr(cause, "status_code", None) or getattr(cause, "code", None)
        msg = str(cause)
        lower = msg.lower()
        if is_model_unavailable_error(code, msg):
            target = f" ({model_name})" if model_name else ""
            service = provider or "AI"
            return f"The configured {service} model{target} is outdated, unsupported, or unavailable. Update the model setting in the backend configuration."
        if code == 429 or (code is not None and any(t in lower for t in ("rate limit", "rate_limit", "quota", "resource_exhausted", "tokens per minute"))):
            return "The analysis service has reached its usage limit or free-tier quota. Please wait a few minutes and try again."
        if code in (401, 403):
            target = f" for model ({model_name})" if model_name else ""
            return f"The model service rejected the backend API key or permissions{target}. The site owner needs to check the backend's API key and model permissions."
        if "timeout" in type(cause).__name__.lower():
            return "The analysis service took too long to respond. Please try again shortly."
        cause = cause.__cause__
    return None


def public_processing_error(error: Exception) -> str:
    """Keep library traces in logs, and return a message visitors can act on."""
    if isinstance(error, MediaDownloadError):
        return str(error)
    text = str(error)
    model_hint = Settings.GROQ_STT_MODEL if text.startswith("Transcription failed") else Settings.LLM_MODEL
    provider_hint = "Groq" if (text.startswith("Transcription failed") or Settings.LLM_PROVIDER == "groq") else Settings.LLM_PROVIDER.title()
    classified = classify_provider_error(error, model_name=model_hint, provider=provider_hint)
    if classified:
        return classified
    if isinstance(error, subprocess.CalledProcessError):
        return "We couldn't read the audio in this file. Check that it has an audio track, or try an MP3, M4A, or WAV file."
    if text.startswith((
        "No speech could be transcribed",
        "The model provider's rate limit",
        "The model provider rejected",
        "The configured ",
        "Transcription finished, but",
    )):
        return text
    return "We couldn't process this recording. Please try again, or upload a different audio/video file."
