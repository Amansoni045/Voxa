from backend.config.settings import Settings


def get_llm_client(temperature: float = 0.2):
    errors = Settings.configuration_errors(include_transcription=False)
    if errors:
        raise RuntimeError("; ".join(errors))
    if Settings.LLM_PROVIDER == "mistral":
        from langchain_mistralai import ChatMistralAI
        return ChatMistralAI(
            model=Settings.LLM_MODEL, mistral_api_key=Settings.MISTRAL_API_KEY,
            temperature=temperature, timeout=120, max_retries=2,
        )
    from langchain_groq import ChatGroq
    return ChatGroq(
        model=Settings.LLM_MODEL, api_key=Settings.GROQ_API_KEY,
        temperature=temperature, max_tokens=2048, timeout=120, max_retries=2,
    )
