import urllib.request
import json
import logging
from typing import Any, Dict, List, Optional

from app.core.database import bulk_upsert_models, get_all_models
from app.models.registry_builder import (
    BENCHMARK_SKILLS,
    benchmark_score,
    measured_skills,
    _classify_tier,
    _is_open_weight,
    _build_modalities,
    _build_capabilities,
    _build_ops_static,
    _build_ops_dynamic,
    _build_priors,
    _build_evaluation,
    _build_performance,
    _build_benchmarks,
    _build_domains,
    _build_safety,
    _routing_meta,
    _build_verifier_fit,
)

logger = logging.getLogger("neural_gateway.openrouter_sync")


def _calculate_relative_cost(input_cost: float, output_cost: float) -> float:
    """Compute a blended relative cost score (0-1). Higher = more expensive."""
    blended = 0.35 * input_cost + 0.65 * output_cost
    return min(blended / 30.0, 1.0)


def fetch_openrouter_models() -> List[Dict[str, Any]]:
    """Fetch live models from OpenRouter and map them to Neural Gateway schema."""
    url = "https://openrouter.ai/api/v1/models"
    try:
        req = urllib.request.urlopen(url, timeout=10)
        data = json.loads(req.read())
        return data.get("data", [])
    except Exception as e:
        logger.error(f"Failed to fetch OpenRouter models: {e}")
        return []


def _benchmarks(or_model: Dict[str, Any]) -> Dict[str, Any]:
    return (or_model.get("benchmarks") or {}).get("artificial_analysis") or {}


def _tier_of(or_model: Dict[str, Any]) -> str:
    return _classify_tier(or_model.get("id", "").split("/")[-1])


def benchmark_scale(or_models: List[Dict[str, Any]], enough: int = 5) -> Dict[str, Dict[str, float]]:
    """What the benchmark numbers are compared with.

    "best" is the highest index that any model reached. "tier" is the average score of the
    measured models in each tier, which is where a model without a benchmark starts. A tier
    with only a few measured models is left out and keeps its built-in starting score.
    """
    measured = [(_tier_of(m), _benchmarks(m)) for m in or_models]
    best = {index: max((b[index] for _, b in measured if b.get(index) is not None), default=100.0)
            for index in BENCHMARK_SKILLS}
    tiers: Dict[str, List[float]] = {}
    for tier, bench in measured:
        if bench.get("intelligence_index") is not None:
            tiers.setdefault(tier, []).append(benchmark_score(bench["intelligence_index"], best["intelligence_index"]))
    return {"best": best, "tier": {t: sum(v) / len(v) for t, v in tiers.items() if len(v) >= enough}}


def _price_per_million(pricing: Dict[str, Any], key: str) -> Optional[float]:
    """OpenRouter gives prices per token. A negative one means that the price varies."""
    try:
        price = float(pricing.get(key) or 0.0) * 1_000_000
    except (ValueError, TypeError):
        return None
    return price if price >= 0 else None


def map_model_to_registry(or_model: Dict[str, Any], scale: Optional[Dict[str, Dict[str, float]]] = None) -> Dict[str, Any]:
    """Map an OpenRouter model dictionary to the Neural Gateway registry schema.

    `scale` comes from benchmark_scale(), so that the benchmarks of all models are
    compared with one another.
    """
    full_id = or_model.get("id", "")  # like "openai/gpt-4o"
    provider, _, name = full_id.rpartition("/")
    provider = provider or "Unknown"

    tier = _classify_tier(name)
    aa_data = _benchmarks(or_model)

    # What the model takes and can do, as OpenRouter lists it. Where it lists nothing, the
    # builder guesses from the name.
    arch = or_model.get("architecture") or {}
    inputs, outputs = arch.get("input_modalities") or [], arch.get("output_modalities") or []
    supported = or_model.get("supported_parameters") or []
    modalities = _build_modalities(name, tier, inputs)
    capabilities = _build_capabilities(name, tier, modalities)
    capabilities["web_search"] = True  # OpenRouter can add a web search to any model
    if outputs:
        capabilities["text_output"] = "text" in outputs
    if supported:
        capabilities["json_mode"] = bool({"response_format", "structured_outputs"} & set(supported))
        capabilities["function_calling"] = "tools" in supported

    perf = _build_performance(name, tier, aa_data, scale, sees=modalities["image"], hears=modalities["audio"])

    pricing_data = or_model.get("pricing") or {}
    input_cost = _price_per_million(pricing_data, "prompt") or 0.0
    output_cost = _price_per_million(pricing_data, "completion") or 0.0

    entry: Dict[str, Any] = {
        "name": full_id,  # Keep the full openrouter ID as the unique name so we can call it easily via LiteLLM/OpenAI
        "provider": provider.capitalize(),
        "tier": tier,
        "status": "active",
        "api_available": True,
        "hugging_face_id": or_model.get("hugging_face_id") or "",
        # OpenRouter links the published weights of a model that has them.
        "open_weight": bool(or_model["hugging_face_id"]) if "hugging_face_id" in or_model else _is_open_weight(provider, name),
        "allowed_regions": ["global"],
        "modalities": modalities,
        "capabilities": capabilities,
        "context": {"window": or_model.get("context_length") or 8000},
        "pricing": {
            "input_cost": round(input_cost, 6),
            "output_cost": round(output_cost, 6),
            "relative_cost_score": round(_calculate_relative_cost(input_cost, output_cost), 3),
        },
        "ops_static": _build_ops_static(tier),
        "ops_dynamic": _build_ops_dynamic(tier),
        "priors": _build_priors(name),
        "evaluation": _build_evaluation(),  # Blank slate
        "performance": perf,
        "benchmarks": _build_benchmarks(perf),
        "domains": _build_domains(name, tier, perf),
        "safety": _build_safety(tier),
        "routing": _routing_meta(tier == "Economy"),
        "verifier_fit": _build_verifier_fit(perf),
        "evidence": {
            "source": "unverified_provider_metadata",
            "eligible_for_auto_route": False,
            "evaluated_task_families": [],
            "measured_skills": measured_skills(aa_data),
        },
    }

    # Patch in real Artificial Analysis throughput/latency if available.
    # AA provides: output_tokens_per_second (throughput) and latency (TTFT p50, in seconds).
    # These are the gold-standard numbers — always prefer them over tier defaults.
    if aa_data.get("output_tokens_per_second"):
        entry["ops_dynamic"]["tokens_per_sec"] = float(aa_data["output_tokens_per_second"])
    first_token = next((aa_data[k] for k in ("latency", "time_to_first_token") if aa_data.get(k) is not None), None)
    if first_token is not None:
        entry["ops_dynamic"]["recent_latency_ms"] = float(first_token) * 1000.0

    return entry


# How the registry marks entries that came from OpenRouter, and not from a person.
_FROM_OPENROUTER = {"unverified_provider_metadata", "live_benchmark_sync"}


def sync_openrouter_models() -> None:
    """Pull models from OpenRouter and sync them to the SQLite database."""
    logger.info("Fetching live models from OpenRouter API...")
    or_models = fetch_openrouter_models()

    if not or_models:
        logger.warning("No models retrieved from OpenRouter. Sync aborted.")
        return

    logger.info(f"Retrieved {len(or_models)} models. Syncing to database...")

    current_map = {m["name"]: m for m in get_all_models()}
    if current_map:
        logger.info(f"Database already contains {len(current_map)} models. Refreshing from OpenRouter.")

    scale = benchmark_scale(or_models)
    updated_models = []
    for or_model in or_models:
        model_id = or_model.get("id", "")
        # Neural Gateway should route to base models, not other meta-routers
        if model_id.startswith("openrouter/"):
            continue

        pricing = or_model.get("pricing") or {}
        prices = [_price_per_million(pricing, key) for key in ("prompt", "completion")]
        if not pricing or None in prices or (not any(prices) and "free" not in model_id.lower()):
            # Skip models with no fixed price unless explicitly free
            continue

        mapped = map_model_to_registry(or_model, scale)
        # Preserve what was learned from outcomes, and whether the model may be picked,
        # until the benchmark sync that runs next has looked at it again
        existing = current_map.get(mapped["name"])
        if existing:
            mapped["priors"] = existing.get("priors", mapped["priors"])
            mapped["evaluation"] = existing.get("evaluation", mapped["evaluation"])
            mapped["evidence"]["eligible_for_auto_route"] = (existing.get("evidence") or {}).get("eligible_for_auto_route", False)
        updated_models.append(mapped)

    # A model that OpenRouter no longer lists can't be called any more.
    listed = {m["name"] for m in updated_models}
    gone = [m for m in current_map.values()
            if m["name"] not in listed and m.get("status") == "active"
            and (m.get("evidence") or {}).get("source") in _FROM_OPENROUTER]
    for model in gone:
        model["status"] = "inactive"

    bulk_upsert_models(updated_models + gone)

    logger.info(f"Successfully synced {len(updated_models)} models to database ({len(or_models)} raw fetched from OpenRouter, {len(gone)} no longer offered).")
