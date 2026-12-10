import glob
import os
import shutil
import uuid
import yt_dlp
from backend.config.constants import DOWNLOAD_DIR
from backend.shared.cleanup import cleanup_files
from backend.shared.file_utils import ensure_directory
from backend.shared.logger import get_logger

logger = get_logger("voxa.youtube")


class MediaDownloadError(RuntimeError):
    """A safe, actionable message for a failed media download."""


def download_error_message(error: Exception, warnings=()) -> str:
    text = (str(error) + " " + " ".join(warnings)).lower()
    if any(term in text for term in ("http error 429", "http error 403", "confirm you're not a bot", "sign in to confirm you’re not a bot")):
        return ("YouTube is refusing download requests from our server right now. "
                "Please upload the video or audio file instead. Retrying this link may not help.")
    if any(term in text for term in ("private video", "video unavailable", "removed", "members-only", "age-restricted")):
        return "This video is unavailable or requires sign-in. Choose a public video, or upload the video/audio file directly."
    if any(term in text for term in ("timed out", "timeout", "network is unreachable", "temporary failure")):
        return "The video download timed out or lost its connection. Please try again, or upload the video/audio file directly."
    return ("We couldn't download this YouTube video. The video may be unavailable, restricted, "
            "or blocking downloads from our server. Try another public video, or upload the video/audio file directly.")


def download_youtube_audio(url: str) -> str:
    ensure_directory(DOWNLOAD_DIR)
    prefix = os.path.join(DOWNLOAD_DIR, f"voxa_{uuid.uuid4().hex}_")
    warnings = []
    class DownloadLogger:
        def debug(self, message):
            logger.debug("%s", message)
        def warning(self, message):
            warnings.append(str(message))
            logger.warning("%s", message)
        def error(self, message):
            logger.error("%s", message)
    options = {
        "logger": DownloadLogger(),
        "format": "bestaudio/best",
        "outtmpl": prefix + "%(id)s.%(ext)s",
        "quiet": True,
        "noprogress": True,
        "noplaylist": True,
        "socket_timeout": 20,
        "retries": 2,
        "extractor_retries": 1,
        "fragment_retries": 2,
    }
    node = shutil.which("node")
    if node:
        options["js_runtimes"] = {"node": {"path": node}}
    try:
        # Conversion happens once in process_audio_input, using incremental FFmpeg.
        with yt_dlp.YoutubeDL(options) as downloader:
            info = downloader.extract_info(url, download=True)
            path = downloader.prepare_filename(info)
        if not os.path.isfile(path):
            raise RuntimeError("No downloadable audio file was returned")
        return path
    except Exception as error:
        logger.exception("Media download failed")
        cleanup_files(glob.glob(prefix + "*"))
        raise MediaDownloadError(download_error_message(error, warnings)) from error
