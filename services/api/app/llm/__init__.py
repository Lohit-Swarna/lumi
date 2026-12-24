from __future__ import annotations

from ..config import Settings
from .base import LLM, LLMError, VisionUnavailable, parse_json
from .fake import FakeLLM
from .ollama import OllamaLLM
from .openai_compat import OpenAICompatLLM


def build_llm(settings: Settings, runtime=None) -> LLM:  # noqa: ANN001
    """``runtime`` is the :class:`~app.llm.llamacpp.LlamaCppRuntime` for ``llm_backend=llamacpp``."""
    if settings.llm_backend == "fake":
        return FakeLLM()
    if settings.llm_backend == "ollama":
        return OllamaLLM(settings.ollama_url, settings.ollama_model, timeout=settings.ollama_timeout,
                         temperature=settings.llm_temperature)
    if settings.llm_backend == "llamacpp":
        if runtime is None:
            raise ValueError("llm_backend=llamacpp needs the local runtime")
        return OpenAICompatLLM(runtime.chat_url, "local", timeout=settings.ollama_timeout,
                               temperature=settings.llm_temperature, name="llamacpp", health_fn=runtime.llm_health,
                               vision=getattr(runtime, "vision", None) or False)
    if settings.llm_backend == "openai":
        if not settings.openai_base_url:
            raise ValueError("llm_backend=openai needs MA_OPENAI_BASE_URL")
        return OpenAICompatLLM(settings.openai_base_url, settings.openai_model or "local",
                               api_key=settings.openai_api_key, timeout=settings.ollama_timeout,
                               temperature=settings.llm_temperature)
    raise ValueError(f"unknown llm backend {settings.llm_backend!r}")


__all__ = ["LLM", "LLMError", "VisionUnavailable", "FakeLLM", "OllamaLLM", "OpenAICompatLLM", "build_llm", "parse_json"]
