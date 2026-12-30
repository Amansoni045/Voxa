import os

from dotenv import load_dotenv

load_dotenv()


class Settings:
    LLM_PROVIDER = os.getenv("LLM_PROVIDER", "groq").lower()
    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
    GEMINI_YOUTUBE_MODEL = os.getenv("GEMINI_YOUTUBE_MODEL", "gemini-3.8-flash")
    GEMINI_YOUTUBE_FALLBACK_MODELS = [
        m.strip()
        for m in os.getenv("GEMINI_YOUTUBE_FALLBACK_MODELS", "gemini-3.6-flash,gemini-3.5-flash-lite").split(",")
        if m.strip()
    ]
    GEMINI_MAX_OUTPUT_TOKENS = int(os.getenv("GEMINI_MAX_OUTPUT_TOKENS", "6144"))
    GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
    LLM_MODEL = os.getenv("LLM_MODEL", "openai/gpt-oss-20b" if LLM_PROVIDER == "groq" else "mistral-small-latest")
    LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "1024"))
    MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY", "")
    TRANSCRIPTION_PROVIDER = os.getenv("TRANSCRIPTION_PROVIDER", "groq").lower()
    GROQ_STT_MODEL = os.getenv("GROQ_STT_MODEL", "whisper-large-v3-turbo")
    SARVAM_API_KEY = os.getenv("SARVAM_API_KEY", "")
    WHISPER_MODEL = os.getenv("WHISPER_MODEL", "base")
    SARVAM_MODEL = os.getenv("SARVAM_STT_MODEL", "saaras:v2.5")
    MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "100"))
    CORS_ORIGINS = [value.strip() for value in os.getenv(
        "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",") if value.strip()]

    @classmethod
    def configuration_errors(cls, include_transcription=True):
        errors = []
        if cls.LLM_PROVIDER not in ("groq", "mistral"):
            errors.append("LLM_PROVIDER must be groq or mistral")
        elif not (cls.GROQ_API_KEY if cls.LLM_PROVIDER == "groq" else cls.MISTRAL_API_KEY):
            errors.append(f"{cls.LLM_PROVIDER.upper()}_API_KEY is required")
        if include_transcription:
            if cls.TRANSCRIPTION_PROVIDER not in ("groq", "local"):
                errors.append("TRANSCRIPTION_PROVIDER must be groq or local")
            elif cls.TRANSCRIPTION_PROVIDER == "groq" and not cls.GROQ_API_KEY:
                if "GROQ_API_KEY is required" not in errors:
                    errors.append("GROQ_API_KEY is required")
        return errors
