import glob
import subprocess
from backend.audio.youtube import download_youtube_audio
from backend.audio.converter import convert_to_wav
from backend.config.constants import AUDIO_CHUNK_MINUTES
from backend.shared.cleanup import cleanup_files


def chunk_audio(wav_path: str, chunk_minutes: int = AUDIO_CHUNK_MINUTES) -> list:
    pattern = f"{wav_path}_chunk_%05d.wav"
    try:
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", wav_path,
            "-f", "segment", "-segment_time", str(chunk_minutes * 60),
            "-reset_timestamps", "1", "-c:a", "copy", pattern,
        ], check=True, capture_output=True, timeout=1800)
        return sorted(glob.glob(f"{wav_path}_chunk_*.wav"))
    except BaseException:
        cleanup_files(glob.glob(f"{wav_path}_chunk_*.wav"))
        raise


def process_audio_input(source: str) -> tuple[list[str], list[str]]:
    intermediates = []
    try:
        if source.startswith(("http://", "https://")):
            source = download_youtube_audio(source)
            intermediates.append(source)
        wav_path = convert_to_wav(source)
        intermediates.append(wav_path)
        return chunk_audio(wav_path), intermediates
    except BaseException:
        cleanup_files(intermediates)
        raise
