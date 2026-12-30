import os
import time

import requests
from pydub import AudioSegment

from backend.audio.language import detect_audio_language, get_whisper_model
from backend.config.constants import (
    MAX_RETRIES,
    REQUEST_TIMEOUT,
    SARVAM_PIECE_SECONDS,
    SARVAM_STT_TRANSLATE_URL,
)
from backend.config.settings import Settings
from backend.shared.logger import get_logger

logger = get_logger("voxa.transcription")


def transcribe_chunk_whisper(chunk_path: str) -> str:
    model = get_whisper_model()
    result = model.transcribe(chunk_path, task="transcribe")
    return result["text"]


def _send_to_sarvam(piece_path: str, max_retries: int = MAX_RETRIES) -> str:
    if not Settings.SARVAM_API_KEY:
        raise RuntimeError("SARVAM_API_KEY is not set in environment.")

    headers = {"api-subscription-key": Settings.SARVAM_API_KEY}

    for attempt in range(1, max_retries + 1):
        try:
            with open(piece_path, "rb") as f:
                files = {"file": (os.path.basename(piece_path), f, "audio/wav")}
                data = {"model": Settings.SARVAM_MODEL, "with_diarization": "false"}
                response = requests.post(
                    SARVAM_STT_TRANSLATE_URL,
                    headers=headers,
                    files=files,
                    data=data,
                    timeout=REQUEST_TIMEOUT,
                )

            response.raise_for_status()
            return response.json().get("transcript", "")

        except (requests.Timeout, requests.ConnectionError, requests.HTTPError) as e:
            is_retriable = False
            if isinstance(e, (requests.Timeout, requests.ConnectionError)):
                is_retriable = True
            elif isinstance(e, requests.HTTPError) and e.response is not None:
                if e.response.status_code in (429, 500, 502, 503, 504):
                    is_retriable = True

            if is_retriable and attempt < max_retries:
                delay = 2 ** (attempt - 1)
                logger.warning(
                    "Temporary error (%s). Retrying attempt %d/%d after %ds delay...",
                    e,
                    attempt,
                    max_retries,
                    delay,
                )
                time.sleep(delay)
            else:
                logger.error("Failed to transcribe piece %s after %d attempt(s): %s", piece_path, attempt, e)
                raise e


def transcribe_chunk_sarvam(chunk_path: str) -> str:
    audio = AudioSegment.from_wav(chunk_path)
    piece_ms = SARVAM_PIECE_SECONDS * 1000

    full_text = ""
    total_pieces = (len(audio) + piece_ms - 1) // piece_ms

    for i, start in enumerate(range(0, len(audio), piece_ms)):
        piece = audio[start : start + piece_ms]
        piece_path = f"{chunk_path}_sv_{i}.wav"
        piece.export(piece_path, format="wav")

        try:
            logger.info("Sarvam piece %d/%d...", i + 1, total_pieces)
            full_text += _send_to_sarvam(piece_path) + " "
        finally:
            if os.path.exists(piece_path):
                os.remove(piece_path)

    return full_text.strip()


def transcribe_chunk_groq(chunk_path: str) -> str:
    from groq import Groq

    if not Settings.GROQ_API_KEY:
        raise RuntimeError("GROQ_API_KEY is required for hosted transcription.")
    with Groq(api_key=Settings.GROQ_API_KEY, timeout=120, max_retries=2) as client:
        with open(chunk_path, "rb") as audio:
            result = client.audio.transcriptions.create(
                file=(os.path.basename(chunk_path), audio),
                model=Settings.GROQ_STT_MODEL,
                response_format="json",
            )
    return result.text


def transcribe_chunk(chunk_path: str, language: str = "english") -> str:
    if Settings.TRANSCRIPTION_PROVIDER == "groq":
        return transcribe_chunk_groq(chunk_path)
    if language.lower() in ("hinglish", "sarvam"):
        return transcribe_chunk_sarvam(chunk_path)
    return transcribe_chunk_whisper(chunk_path)


def transcribe_all(chunks: list, language: str = "auto") -> str:
    if not chunks:
        return ""

    if Settings.TRANSCRIPTION_PROVIDER == "local" and language.lower() == "auto" and Settings.SARVAM_API_KEY:
        detected, confidence = detect_audio_language(chunks[0])
        language = "english" if detected == "en" and confidence >= 0.6 else "sarvam"

    # Process in order to limit memory use and avoid bursts of API requests.
    parts = []
    for index, chunk in enumerate(chunks, start=1):
        logger.info("Transcribing chunk %d/%d", index, len(chunks))
        try:
            text = transcribe_chunk(chunk, language=language)
        except Exception as error:
            raise RuntimeError(f"Transcription failed for chunk {index}/{len(chunks)}") from error
        if text:
            parts.append(text)
    return " ".join(parts).strip()
