"""Decode audio directly into small WAV files for transcription."""
import subprocess
import wave
from pathlib import Path

from backend.config.constants import AUDIO_CHUNK_MINUTES
from backend.shared.ffmpeg_utils import is_ffmpeg_available


def prepare_audio(source: str, directory: str) -> tuple[list[str], float]:
    if not is_ffmpeg_available():
        raise RuntimeError("FFmpeg is unavailable")

    output = Path(directory)
    # Decode and split in one pass so a full-length WAV never needs to be saved.
    command = [
        "ffmpeg", "-nostdin", "-v", "error", "-i", source,
        "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
        "-f", "segment", "-segment_time", str(AUDIO_CHUNK_MINUTES * 60),
        "-reset_timestamps", "1", str(output / "chunk_%05d.wav"),
    ]
    subprocess.run(command, check=True, capture_output=True, timeout=1800)

    chunks = sorted(str(path) for path in output.glob("chunk_*.wav"))
    duration = 0.0
    for chunk in chunks:
        with wave.open(chunk, "rb") as audio:
            duration += audio.getnframes() / audio.getframerate()
    return chunks, duration
