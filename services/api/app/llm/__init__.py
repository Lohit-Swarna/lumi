from __future__ import annotations

from ..config import Settings
from .base import LLM, LLMError, parse_json
from .fake import FakeLLM
from .ollama import OllamaLLM


def build_llm(settings: Settings) -> LLM:
    if settings.llm_backend == "fake":
        return FakeLLM()
    if settings.llm_backend == "ollama":
        return OllamaLLM(settings.ollama_url, settings.ollama_model, timeout=settings.ollama_timeout,
                         temperature=settings.llm_temperature)
    raise ValueError(f"unknown llm backend {settings.llm_backend!r}")


__all__ = ["LLM", "LLMError", "FakeLLM", "OllamaLLM", "build_llm", "parse_json"]
