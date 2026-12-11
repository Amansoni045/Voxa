from backend.config.settings import Settings


def get_llm_client(temperature: float = 0.2, max_tokens: int | None = None):
    errors = Settings.configuration_errors(include_transcription=False)
    if errors:
        raise RuntimeError("; ".join(errors))
    token_limit = max_tokens or Settings.LLM_MAX_TOKENS
    if Settings.LLM_PROVIDER == "mistral":
        from langchain_mistralai import ChatMistralAI
        return ChatMistralAI(
            model=Settings.LLM_MODEL, mistral_api_key=Settings.MISTRAL_API_KEY,
            temperature=temperature, max_tokens=token_limit, timeout=120, max_retries=2,
        )
    from langchain_groq import ChatGroq
    kwargs = {
        "model": Settings.LLM_MODEL,
        "api_key": Settings.GROQ_API_KEY,
        "temperature": temperature,
        "max_tokens": token_limit,
        "timeout": 120,
        "max_retries": 2,
    }
    if "gpt-oss" in Settings.LLM_MODEL.lower():
        kwargs["reasoning_effort"] = "low"
    return ChatGroq(**kwargs)
