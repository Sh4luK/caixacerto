from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://caixacerto:caixacerto@db:5432/caixacerto"
    secret_key: str
    access_token_minutes: int = 60 * 12
    cors_origins: str = "http://localhost:8080,http://localhost:5173"

    seed_demo: bool = False

    anthropic_api_key: str | None = None
    advisor_model: str = "claude-opus-5-5"
    advisor_effort: str = "medium"
    advisor_fallbacks: bool = True
    insights_refresh_minutes: int = 60

    # link da recuperação de senha; sem SMTP_HOST o link só aparece no log do backend
    app_url: str = "http://localhost:8080"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    reset_minutes: int = 60

    pin_max_failures: int = 5  # erros seguidos no terminal da loja
    pin_window_failures: int = 20  # erros no período, mesmo com acertos no meio
    pin_lock_minutes: int = 15

    @field_validator("secret_key")
    @classmethod
    def _strong_secret(cls, v: str) -> str:
        if len(v) < 32 or v.lower().startswith("troque"):
            raise ValueError("SECRET_KEY ausente ou fraca: gere com `openssl rand -hex 32` e defina no .env")
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()
