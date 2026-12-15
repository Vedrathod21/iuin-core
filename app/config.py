"""Environment-driven configuration for IUIN Core."""
from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        protected_namespaces=("settings_",),
    )

    environment: str = "development"
    mock_mode: bool = True
    api_key: str = ""
    require_api_key: bool = False
    cors_origins: List[str] = Field(default_factory=lambda: ["http://localhost:3000"])
    request_timeout_seconds: float = 60.0

    model_a_base_url: str = "http://localhost:11434/v1"
    model_a_api_key: str = "ollama"
    model_a_name: str = "llama3.2"

    model_b_base_url: str = "http://localhost:11434/v1"
    model_b_api_key: str = "ollama"
    model_b_name: str = "mistral"

    model_c_base_url: str = "http://localhost:11434/v1"
    model_c_api_key: str = "ollama"
    model_c_name: str = "phi3"

    host: str = "0.0.0.0"
    port: int = 8000

    brand_name: str = "Cloud Dynasty"
    project_name: str = "Infinity Universal Intelligence Network"
    project_abbr: str = "IUIN"
    tagline: str = "Beyond Boundaries. Beyond Time."


@lru_cache()
def get_settings() -> Settings:
    return Settings()
