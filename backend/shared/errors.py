import subprocess
from backend.audio.youtube import MediaDownloadError


def public_processing_error(error: Exception) -> str:
    """Keep library traces in logs, and return a message visitors can act on."""
    if isinstance(error, MediaDownloadError):
        return str(error)
    cause = error
    seen = set()
    while cause and id(cause) not in seen:
        seen.add(id(cause))
        code = getattr(cause, 'status_code', None)
        if code == 429:
            return "The analysis service has reached its usage limit. Please wait a few minutes and try again."
        if code in (401, 403):
            return "The model service could not be accessed. The site owner needs to check the backend's API key and model permissions."
        if 'timeout' in type(cause).__name__.lower():
            return "The analysis service took too long to respond. Please try again shortly."
        cause = cause.__cause__
    if isinstance(error, subprocess.CalledProcessError):
        return "We couldn't read the audio in this file. Check that it has an audio track, or try an MP3, M4A, or WAV file."
    text = str(error)
    if text.startswith(("No speech could be transcribed", "The model provider's rate limit", "The model provider rejected", "Transcription finished, but")):
        return text
    return "We couldn't process this recording. Please try again, or upload a different audio/video file."
