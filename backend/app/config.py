from pydantic_settings import BaseSettings
from functools import lru_cache
from enum import Enum


class ModelProvider(str, Enum):
    OLLAMA = "ollama"
    ANTHROPIC = "anthropic"


class Settings(BaseSettings):

    # Provider
    model_provider: ModelProvider = ModelProvider.OLLAMA

    # Anthropic Models
    anthropic_api_key: str = ""
    model_haiku: str = "claude-haiku-3-5-20241022"
    model_sonnet: str = "claude-sonnet-4-5"
    model_opus: str = "claude-opus-4-5"

    # Ollama
    ollama_base_url: str = "http://localhost:11434"
    ollama_model_fast: str = "phi4-mini"
    ollama_model_mid: str = "mistral"
    ollama_model_large: str = "llama3.1:8b"

    # Routing Thresholds
    complexity_haiku_max: float = 0.4
    complexity_sonnet_max: float = 0.75
    hitl_confidence_threshold: float = 0.70

    # Supabase
    supabase_url: str = ""
    supabase_key: str = ""

    # Integrations
    slack_webhook_url: str = ""
    jira_base_url: str = ""
    jira_api_token: str = ""
    jira_email: str = ""
    salesforce_client_id: str = ""
    salesforce_client_secret: str = ""
    pagerduty_api_key: str = ""

    #App Configuration
    app_env: str = "development"
    log_level: str = "INFO"
    app_name: str = "AgentOps"
    app_version: str = "0.1.0"

    class Config:
        env_file = ".env"
        case_sensitive = False


@lru_cache()
def get_settings() -> Settings:
    return Settings()