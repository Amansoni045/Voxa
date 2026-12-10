import os
import subprocess
from backend.shared.ffmpeg_utils import is_ffmpeg_available


def convert_to_wav(input_path: str) -> str:
    """Decode incrementally with FFmpeg instead of holding an entire recording in RAM."""
    if not is_ffmpeg_available():
        raise RuntimeError("FFmpeg is unavailable")
    output_path = os.path.splitext(input_path)[0] + "_converted.wav"
    try:
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", input_path,
            "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output_path,
        ], check=True, capture_output=True, timeout=1800)
        return output_path
    except BaseException:
        if os.path.exists(output_path):
            os.remove(output_path)
        raise
