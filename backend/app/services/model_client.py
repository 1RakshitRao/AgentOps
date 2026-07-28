
import time
from dataclasses import dataclass
import httpx
import structlog

from app.config import get_settings, ModelProvider
from app.models.schemas import ModelTier

log = structlog.get_logger()
settings = get_settings()


ANTHROPIC_COSTS = {
    "claude-haiku-3-5-20241022": {"input": 0.80,  "output": 4.00},
    "claude-sonnet-4-5":         {"input": 3.00,  "output": 15.00},
    "claude-opus-4-5":           {"input": 15.00, "output": 75.00},
}


# Model Response

@dataclass
class ModelResponse:
    content: str
    input_tokens: int
    output_tokens: int
    cost_usd: float
    provider: str
    model: str
    latency_ms: int

    @property
    def total_tokens(self) -> int:
        return self.input_tokens + self.output_tokens


# Model Resolution

def resolve_model(tier: ModelTier) -> str:
    """
    Map a ModelTier to the actual model name string
    based on the current provider setting.
    """
    if settings.model_provider == ModelProvider.OLLAMA:
        mapping = {
            ModelTier.HAIKU:  settings.ollama_model_fast,
            ModelTier.SONNET: settings.ollama_model_mid,
            ModelTier.OPUS:   settings.ollama_model_large,
        }
    else:
        mapping = {
            ModelTier.HAIKU:  settings.model_haiku,
            ModelTier.SONNET: settings.model_sonnet,
            ModelTier.OPUS:   settings.model_opus,
        }

    return mapping[tier]


# Token Estimation (Ollama only)

def _estimate_tokens(text: str) -> int:
    """
    Ollama doesn't always return token counts.
    Rough estimate: words * 1.3 covers most tokenizers.
    """
    return max(1, int(len(text.split()) * 1.3))


# Ollama Call

async def _call_ollama(
    system: str,
    user: str,
    model: str,
    max_tokens: int,
) -> ModelResponse:
    """Call Ollama chat endpoint. Returns ModelResponse."""

    start = time.time()

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user",   "content": user},
        ],
        "stream": False,
        "options": {
            "num_predict": max_tokens,
            "temperature": 0.1,
        }
    }

    try:
        async with httpx.AsyncClient(
            base_url=settings.ollama_base_url,
            timeout=120.0
        ) as client:
            response = await client.post("/api/chat", json=payload)
            response.raise_for_status()

        latency_ms = int((time.time() - start) * 1000)
        data = response.json()
        content = data.get("message", {}).get("content", "").strip()

        # Use Ollama's token counts if available, else estimate
        input_tokens  = data.get("prompt_eval_count") or _estimate_tokens(system + user)
        output_tokens = data.get("eval_count") or _estimate_tokens(content)

        log.debug(
            "model_client.ollama.ok",
            model=model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=latency_ms,
        )

        return ModelResponse(
            content=content,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost_usd=0.0,
            provider="ollama",
            model=model,
            latency_ms=latency_ms,
        )

    except httpx.ConnectError:
        raise RuntimeError(
            f"Cannot connect to Ollama at {settings.ollama_base_url}. "
            "Is Ollama running? Start it with: ollama serve"
        )
    except httpx.HTTPStatusError as e:
        raise RuntimeError(f"Ollama returned error {e.response.status_code}: {e.response.text}")


# Anthropic Call

async def _call_anthropic(
    system: str,
    user: str,
    model: str,
    max_tokens: int,
) -> ModelResponse:
    """Call Anthropic API. Returns ModelResponse."""

    from anthropic import AsyncAnthropic

    if not settings.anthropic_api_key:
        raise RuntimeError(
            "ANTHROPIC_API_KEY is not set. "
            "Add it to your .env file or switch MODEL_PROVIDER=ollama"
        )

    start = time.time()
    client = AsyncAnthropic(api_key=settings.anthropic_api_key)

    response = await client.messages.create(
        model=model,
        max_tokens=max_tokens,
        system=system,
        messages=[{"role": "user", "content": user}],
    )

    latency_ms = int((time.time() - start) * 1000)
    content = response.content[0].text.strip()

    input_tokens  = response.usage.input_tokens
    output_tokens = response.usage.output_tokens

    # Calculate cost
    costs = ANTHROPIC_COSTS.get(model, {"input": 3.00, "output": 15.00})
    cost_usd = (
        (input_tokens  * costs["input"]  / 1_000_000) +
        (output_tokens * costs["output"] / 1_000_000)
    )

    log.debug(
        "model_client.anthropic.ok",
        model=model,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=round(cost_usd, 6),
        latency_ms=latency_ms,
    )

    return ModelResponse(
        content=content,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=cost_usd,
        provider="anthropic",
        model=model,
        latency_ms=latency_ms,
    )


# Public Interface

async def call_model(
    system: str,
    user: str,
    tier: ModelTier = ModelTier.HAIKU,
    max_tokens: int = 512,
) -> ModelResponse:
    """
    Single entry point for every LLM call in AgentOps.

    Usage:
        response = await call_model(
            system="You are a classifier...",
            user="Classify this: CPU at 98%",
            tier=ModelTier.HAIKU,
            max_tokens=256,
        )
        print(response.content)
        print(response.cost_usd)

    Provider is resolved from MODEL_PROVIDER env var.
    Tier is mapped to the correct model name automatically.
    """
    model = resolve_model(tier)

    log.info(
        "model_client.call",
        provider=settings.model_provider,
        tier=tier,
        model=model,
        max_tokens=max_tokens,
    )

    if settings.model_provider == ModelProvider.OLLAMA:
        return await _call_ollama(system, user, model, max_tokens)
    else:
        return await _call_anthropic(system, user, model, max_tokens)