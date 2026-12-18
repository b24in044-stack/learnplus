from functools import lru_cache
from urllib.parse import urlsplit

from pydantic import AliasChoices, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        hide_input_in_errors=True,
    )

    groq_api_key: SecretStr | None = None
    groq_model: str = "qwen/qwen3.8-27b"
    app_environment: str = Field(
        default="development",
        validation_alias=AliasChoices("APP_ENV", "NODE_ENV", "app_environment"),
    )
    supabase_url: str | None = None
    supabase_publishable_key: SecretStr | None = None
    supabase_service_role_key: SecretStr | None = Field(
        default=None,
        validation_alias=AliasChoices("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"),
    )
    ai_service_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,"
        "http://localhost:3002,http://127.0.0.1:3002"
    )
    provider_timeout_seconds: float = Field(default=30.0, gt=0, le=120)
    max_input_characters: int = Field(default=6000, ge=500, le=20000)
    max_output_tokens: int = Field(default=900, ge=64, le=4096)
    assignment_max_output_tokens: int = Field(default=3200, ge=512, le=4096)
    secure_assignments_enabled: bool = False
    profile_strong_accuracy: int = Field(default=80, ge=2, le=100)
    profile_developing_accuracy: int = Field(default=50, ge=1, le=99)
    profile_min_questions: int = Field(default=3, ge=2)
    profile_min_assignments: int = Field(default=2, ge=2)
    profile_trend_change: int = Field(default=5, ge=1, le=100)
    tracing_thresholds: tuple[int, int, int] = (40, 70, 90)

    @field_validator("tracing_thresholds")
    @classmethod
    def ordered_tracing_thresholds(cls, values):
        if not 0 < values[0] < values[1] < values[2] <= 100:
            raise ValueError("Tracing thresholds must increase within 0 to 100.")
        return values
    max_history_messages: int = Field(default=20, ge=0, le=50)
    ai_requests_per_minute: int = Field(default=10, ge=1, le=120)
    public_demo_read_only: bool = False
    pilot_invite_only: bool = False
    pilot_institution_id: str | None = None
    ai_pilot_concurrent_requests: int = Field(default=0, ge=0, le=20)
    ai_pilot_requests_per_minute: int = Field(default=0, ge=0, le=120)
    embedding_enabled: bool = True
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_dimension: int = Field(default=384, ge=1, le=4096)
    rag_chunk_size: int = Field(default=600, ge=100, le=2000)
    rag_chunk_overlap: int = Field(default=100, ge=0, le=500)
    rag_max_document_bytes: int = Field(default=10 * 1024 * 1024, ge=1024, le=50 * 1024 * 1024)
    rag_max_extracted_characters: int = Field(default=2_000_000, ge=1000, le=10_000_000)
    rag_max_pages: int = Field(default=1000, ge=1, le=10000)
    rag_max_chunks: int = Field(default=2000, ge=1, le=2000)

    @field_validator("embedding_model")
    @classmethod
    def supported_embedding_model(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("EMBEDDING_MODEL must not be blank.")
        return normalized

    @field_validator("profile_developing_accuracy")
    @classmethod
    def ordered_profile_thresholds(cls, value: int, info) -> int:
        if value >= info.data.get("profile_strong_accuracy", 80):
            raise ValueError("The developing threshold must be below the strong threshold.")
        return value

    @field_validator("rag_chunk_overlap")
    @classmethod
    def valid_chunk_overlap(cls, value: int, info) -> int:
        chunk_size = info.data.get("rag_chunk_size", 600)
        if value >= chunk_size:
            raise ValueError("RAG_CHUNK_OVERLAP must be smaller than RAG_CHUNK_SIZE.")
        return value

    @model_validator(mode="after")
    def require_loopback_supabase_for_local_runtime(self) -> "Settings":
        if not self.supabase_url or self.app_environment in {"production", "test"}:
            return self
        parsed_url = urlsplit(self.supabase_url)
        hostname = parsed_url.hostname
        if (
            parsed_url.scheme in {"http", "https"}
            and hostname
            and hostname.lower() in {"localhost", "127.0.0.1", "::1"}
        ):
            return self
        raise ValueError("Non-production Supabase URLs must use localhost or a loopback IP.")

    @property
    def provider_is_configured(self) -> bool:
        return bool(self.groq_api_key and self.groq_api_key.get_secret_value().strip())

    @property
    def supabase_is_configured(self) -> bool:
        return bool(
            self.supabase_url and self.supabase_url.strip()
            and self.supabase_publishable_key
            and self.supabase_publishable_key.get_secret_value().strip()
        )

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.ai_service_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
