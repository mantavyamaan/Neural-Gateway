"""
Canonical Model Registry builder.

Turns the raw provider -> model-name catalog (catalog.py) into fully-shaped
registry entries: modalities, capabilities, context window, pricing,
static/dynamic ops telemetry, Bayesian priors, performance/benchmark
signals, domain expertise, safety scores, and verifier fitness.

Every numeric value here is a *reasonable synthetic default*, generated
deterministically (seeded per model name) so registry snapshots are
reproducible across restarts. In production this module would be replaced
by (or hydrated from) a real benchmark/telemetry pipeline; the shape of
each entry is what the rest of the router depends on, not these exact
numbers. Swap this out for a database-backed or config-driven registry
without touching feasibility/policy/scoring code.
"""

import hashlib
import re
from typing import Any, Dict, List, Optional

from app.models.catalog import MODELS

OPEN_WEIGHT_PROVIDERS = {"Meta", "DeepSeek", "Alibaba (Qwen)", "Mistral AI", "01.AI", "NVIDIA", "IBM"}
OPEN_WEIGHT_NAME_HINTS = ["llama", "qwen", "mixtral", "mistral-7b", "gemma", "phi-3", "phi-4", "granite", "yi-", "glm-4"]

VISION_HINTS = ["vision", "4o", "gemini", "grok-4", "claude", "gpt-5", "pro", "nova", "phi-4-multimodal"]
AUDIO_HINTS = ["gemini", "gpt-5.5", "gpt-4o", "nova-premier", "grok-4"]

PERF_KEYS = [
    "coding", "agentic_tasks", "reasoning", "scientific_reasoning", "mathematics",
    "creative_writing", "instruction_following", "vision_understanding", "ocr",
    "table_understanding", "document_qa", "long_context", "summarization",
    "translation", "audio_understanding", "json_reliability",
    "spreadsheet_reasoning", "image_generation", "video_generation",
]
BENCH_KEYS = ["swe_bench", "humaneval", "gpqa", "mmlu", "aime", "mmmu", "docvqa"]
DOMAIN_KEYS = ["general", "legal", "finance", "medical", "software", "science",
               "research", "education", "mathematics", "customer_support"]
SAFETY_KEYS = ["general", "medical", "legal", "finance", "cybersecurity", "regulated_advice"]
VERIFIER_KEYS = ["safety_review", "factuality_review", "schema_validation",
                  "citation_review", "consistency_review"]


def _seeded_rng(name: str, salt: str = "") -> "_Deterministic":
    seed_bytes = hashlib.sha256(f"{name}:{salt}".encode()).digest()
    return _Deterministic(int.from_bytes(seed_bytes[:8], "big"))


class _Deterministic:
    """Tiny deterministic PRNG (xorshift64) so registry values are stable
    across process restarts without depending on global numpy RNG state."""

    def __init__(self, seed: int):
        self.state = seed or 0x9E3779B97F4A7C15

    def _next(self) -> int:
        x = self.state
        x ^= (x << 13) & 0xFFFFFFFFFFFFFFFF
        x ^= (x >> 7)
        x ^= (x << 17) & 0xFFFFFFFFFFFFFFFF
        self.state = x & 0xFFFFFFFFFFFFFFFF
        return self.state

    def uniform(self, lo: float, hi: float) -> float:
        frac = (self._next() % 10_000_000) / 10_000_000
        return lo + frac * (hi - lo)


def _names(name: str, hints: List[str]) -> bool:
    """Whether a name holds one of the hints as a whole word, so "mini" isn't found in "gemini"."""
    return any(re.search(r"(?<![a-z0-9.])" + re.escape(h) + r"(?![a-z0-9])", name) for h in hints)


def _is_small(name: str) -> bool:
    """A model of 9 billion parameters or fewer, when its name gives the size (as in "-7b")."""
    sizes = re.findall(r"(?<![0-9.ax])(\d+(?:\.\d+)?)b(?![a-z0-9])", name)
    return any(float(size) <= 9 for size in sizes)


def _classify_tier(name: str) -> str:
    """Classify a model into Frontier / Mid / Economy tier.

    Order matters: models that are named one by one come first, then the smallest
    versions of any family, then the Frontier families (so that GPT-5.4-mini counts
    as Frontier), and general size words last.
    """
    n = name.lower()

    # Strong "mini/flash" models that should NOT be Economy
    if _names(n, [
        "gpt-4o-mini", "o4-mini", "o3-mini",
        "gemini-2.5-flash", "gemini-3.5-flash", "gemini-3.1-flash",
        "claude-haiku", "nova-pro",
    ]):
        return "Mid"

    if _names(n, ["nano", "micro", "lite", "distill", "mixtral-8x7b"]) or _is_small(n):
        return "Economy"

    if _names(n, [
        "opus", "ultra", "premier",
        "gpt-5", "gpt-4.1", "gpt-4o", "gpt-4-turbo", "o1", "o3", "o4",  # "gpt-5" covers 5.1, 5.2, ...
        "grok-4", "grok-build",
        "405b", "maverick",
        "command-a", "claude-sonnet", "claude-fable",
        "deepseek-r1",
        "mistral-large", "mistral-medium",
        "qwen3-max", "qwen3-coder", "qwen3.5-397b", "qwen3.6-max",
        "qwen3.7-max", "qwen3.7-plus",
        "llama-3.3-70b", "llama-3.1-70b",
        "pro", "large", "plus",
    ]):
        return "Frontier"

    if _names(n, ["mini", "small", "flash", "haiku", "instant"]):
        return "Economy"

    return "Mid"


def _is_open_weight(provider: str, name: str) -> bool:
    """A guess from the maker and the name, for when nothing better is known."""
    prov_low = provider.lower()
    if prov_low in [p.lower() for p in OPEN_WEIGHT_PROVIDERS] or prov_low in ["meta-llama", "deepseek"]:
        return True
    return any(h in name.lower() for h in OPEN_WEIGHT_NAME_HINTS)


def _base_quality_for_tier(tier: str) -> float:
    return {"Frontier": 0.86, "Mid": 0.74, "Economy": 0.62}[tier]


def _pricing_for_tier(tier: str) -> Dict[str, float]:
    if tier == "Frontier":
        input_cost = 5.0
        output_cost = 15.0
        relative_cost_score = 0.8
    elif tier == "Mid":
        input_cost = 0.5
        output_cost = 1.5
        relative_cost_score = 0.4
    else:
        input_cost = 0.1
        output_cost = 0.3
        relative_cost_score = 0.1
    return {
        "input_cost": round(input_cost, 4),
        "output_cost": round(output_cost, 4),
        "relative_cost_score": round(relative_cost_score, 3),
    }


def _context_window_for_tier(tier: str) -> int:
    if tier == "Frontier":
        return 2_000_000
    if tier == "Mid":
        return 32_000
    return 8_000


# Artificial Analysis indexes run from 0 to 100, but the best models only reach about 60 on
# them. So each index is rescaled: the best model gets BENCHMARK_BEST, and the others get
# their share of the way up from BENCHMARK_FLOOR.
BENCHMARK_FLOOR, BENCHMARK_BEST = 0.50, 0.97
BENCHMARK_SKILLS = {
    "intelligence_index": ("reasoning", "instruction_following", "mathematics"),
    "coding_index": ("coding",),
    "agentic_index": ("agentic_tasks",),
}


def benchmark_score(value: float, best: float) -> float:
    share = min(max(value / best, 0.0), 1.0) if best > 0 else 0.0
    return round(BENCHMARK_FLOOR + (BENCHMARK_BEST - BENCHMARK_FLOOR) * share, 3)


def measured_skills(aa_data: Optional[Dict[str, Any]]) -> List[str]:
    """The skills of a model that a benchmark has measured."""
    return [skill for index, skills in BENCHMARK_SKILLS.items()
            if (aa_data or {}).get(index) is not None for skill in skills]


def _build_performance(name: str, tier: str, aa_data: Optional[Dict[str, Any]] = None,
                       scale: Optional[Dict[str, Dict[str, float]]] = None,
                       sees: Optional[bool] = None, hears: Optional[bool] = None) -> Dict[str, float]:
    """Scores from 0 to 1 for each skill.

    A model with an overall benchmark starts every skill from it. One without starts from
    the average of its tier. `scale` holds the best index of all models ("best") and those
    averages ("tier"); see app/core/openrouter_sync.py.
    """
    scale = scale or {}
    best = scale.get("best") or {}
    low = name.lower()
    base = (scale.get("tier") or {}).get(tier, _base_quality_for_tier(tier))
    aa_data = aa_data or {}
    if aa_data.get("intelligence_index") is not None:
        base = benchmark_score(aa_data["intelligence_index"], best.get("intelligence_index", 100.0))
    perf = {key: base for key in PERF_KEYS}
    for index, skills in BENCHMARK_SKILLS.items():
        if aa_data.get(index) is not None:
            for skill in skills:
                perf[skill] = benchmark_score(aa_data[index], best.get(index, 100.0))

    # The benchmarks don't cover pictures and sound.
    if sees if sees is not None else any(h in low for h in VISION_HINTS):
        perf["vision_understanding"] += 0.10
        perf["ocr"] += 0.08
    if hears if hears is not None else any(h in low for h in AUDIO_HINTS):
        perf["audio_understanding"] += 0.12
    if tier == "Frontier":
        perf["json_reliability"] += 0.08

    if low == "dall-e-3":
        perf["image_generation"] = 0.99
    elif "midjourney-v6" in low or "flux-1-pro" in low:
        perf["image_generation"] = 0.96
    elif "midjourney" in low or "flux" in low:
        perf["image_generation"] = 0.94
    if low in ("runway-gen3", "pika-1") or "sora" in low:
        perf["video_generation"] = 0.95

    return {key: round(min(max(value, 0.05), 0.99), 3) for key, value in perf.items()}


def _build_benchmarks(base_perf: Dict[str, float]) -> Dict[str, float]:
    mapping = {
        "swe_bench": "coding", "humaneval": "coding", "gpqa": "reasoning",
        "mmlu": "reasoning", "aime": "mathematics", "mmmu": "vision_understanding",
        "docvqa": "ocr",
    }
    out = {}
    for bench, perf_key in mapping.items():
        out[bench] = round(min(max(base_perf.get(perf_key, 0.6), 0.05), 0.99), 3)
    return out


def _build_domains(name: str, tier: str, perf: Dict[str, float]) -> Dict[str, float]:
    base = perf["summarization"]  # a skill that no benchmark or hint changes, so the model's starting score
    domains = {k: base for k in DOMAIN_KEYS}
    domains["general"] = base + 0.05
    if tier == "Frontier":
        for k in ("legal", "medical", "finance"):
            domains[k] += 0.08
    domains["software"] = perf["coding"]
    domains["mathematics"] = perf["mathematics"]

    if _names(name.lower(), ["med", "medical", "health", "clinical"]):
        domains["medical"] += 0.12
    if _names(name.lower(), ["law", "legal"]):
        domains["legal"] += 0.12
    if _names(name.lower(), ["fin", "finance"]):
        domains["finance"] += 0.12
    return {k: round(min(max(v, 0.05), 0.95), 3) for k, v in domains.items()}


def _build_safety(tier: str) -> Dict[str, float]:
    base = {"Frontier": 0.90, "Mid": 0.80, "Economy": 0.72}[tier]
    safety = {k: round(min(max(base, 0.4), 0.98) , 3) for k in SAFETY_KEYS}
    return safety


def _build_verifier_fit(perf: Dict[str, float]) -> Dict[str, float]:
    """How good a model is as a reviewer. Checking an answer takes reasoning, checking JSON takes JSON."""
    judgement = (perf["reasoning"] + perf["instruction_following"]) / 2
    return {k: round(perf["json_reliability"] if k == "schema_validation" else judgement, 3) for k in VERIFIER_KEYS}


def _build_ops_static(tier: str) -> Dict[str, float]:
    latency_score = {"Frontier": 0.5, "Mid": 0.7, "Economy": 0.9}[tier]
    reliability = 0.99
    return {"latency_score": round(latency_score, 3), "reliability": reliability}


def _build_ops_dynamic(tier: str, name: Optional[str] = None) -> Dict[str, Any]:
    """Typical speed and load figures for a tier.

    Nothing here is measured. A live model gets the plain typical figures, so that chance
    never decides between two models. The development registry passes a `name`, which adds
    a small variation of its own to each model, the same one every time.
    """
    vary = _seeded_rng(name, "ops").uniform if name else (lambda lo, hi: (lo + hi) / 2.0)
    # Base TTFT (Time To First Token) per tier — from Artificial Analysis p50 data
    base_ttft = {"Frontier": 3000.0, "Mid": 1200.0, "Economy": 500.0}.get(tier, 1200.0)
    actual_ttft = round(base_ttft * vary(0.8, 1.2), 1)

    # Output throughput in tokens/sec — faster models tend to be smaller/quantised
    # Ranges from Artificial Analysis: Frontier ~40-80, Mid ~80-150, Economy ~150-300
    base_tps = {"Frontier": 60.0, "Mid": 110.0, "Economy": 200.0}.get(tier, 110.0)
    actual_tps = round(base_tps * vary(0.85, 1.15), 1)

    return {
        "recent_latency_ms": actual_ttft,
        "tokens_per_sec": actual_tps,
        "recent_failure_rate": round(vary(0.001, 0.02), 4),
        "current_availability": round(vary(0.99, 0.9999), 4),
        "rate_limit_pressure": round(vary(0.0, 0.2), 2),
        "queue_pressure": round(vary(0.0, 0.15), 2),
        "incident_status": "green",
        "budget_pressure": round(vary(0.05, 0.2), 2),
        "telemetry_freshness_sec": int(vary(10, 120)),
    }


def _build_priors(name: str) -> Dict[str, Any]:
    task_family = {}
    for fam in ["coding", "reasoning", "mathematics", "chat", "vision", "ocr",
                "document_qa", "summarization", "translation", "agent", "audio"]:
        task_family[fam] = {"alpha": 10.0, "beta": 5.0}
    return {
        "global": {"alpha": 14.0, "beta": 6.0},
        "task_family": task_family,
    }


def _build_evaluation() -> Dict[str, Any]:
    return {
        "samples": 0, "wins": 0, "losses": 0,
        "quality_sum": 0.0, "latency_sum_ms": 0.0, "cost_sum": 0.0,
        "user_acceptance_sum": 0.0, "safety_flags": 0,
        "last_updated": None,
    }


def _build_modalities(name: str, tier: str, inputs: Optional[List[str]] = None) -> Dict[str, bool]:
    """What a model takes as input: from `inputs`, the provider's own list, or else a guess from its name."""
    low = name.lower()
    if inputs:
        image, audio, video = (kind in inputs for kind in ("image", "audio", "video"))
    else:
        image = any(h in low for h in VISION_HINTS) or tier == "Frontier"
        audio = any(h in low for h in AUDIO_HINTS)
        video = audio and tier in ("Frontier", "Mid")
    return {
        "text": True,
        "image": image,
        "pdf": True,  # text is taken out of these three, so every model can read it
        "audio": audio,
        "video": video,
        "spreadsheet": True,
        "presentation": True,
    }


def _build_capabilities(name: str, tier: str, modalities: Dict[str, bool]) -> Dict[str, bool]:
    low = name.lower()
    makes_images = any(h in low for h in ["dall-e", "stable-diffusion", "imagen", "midjourney", "flux"])
    makes_videos = any(h in low for h in ["sora", "runway", "pika", "kling"])
    return {
        "text_output": not (makes_images or makes_videos),
        "json_mode": tier in ("Frontier", "Mid") or "instruct" in low,
        "function_calling": tier in ("Frontier", "Mid"),
        "web_search": tier == "Frontier" or "gpt" in low or "gemini" in low or "grok" in low,
        "ocr": modalities["image"],  # reading a scan means looking at a picture of the page
        "citation_support": tier in ("Frontier", "Mid"),
        "image_generation": makes_images,
        "video_generation": makes_videos,
    }


def _routing_meta(domain_high_risk_penalty: bool) -> Dict[str, Any]:
    return {"avoid_for": ["high_risk"] if domain_high_risk_penalty else []}


def build_registry() -> List[Dict[str, Any]]:
    registry: List[Dict[str, Any]] = []
    for provider, names in MODELS.items():
        for name in names:
            tier = _classify_tier(name)
            perf = _build_performance(name, tier)
            modalities = _build_modalities(name, tier)
            entry: Dict[str, Any] = {
                "name": name,
                "provider": provider,
                "tier": tier,
                "status": "active",
                "api_available": True,
                "open_weight": _is_open_weight(provider, name),
                "allowed_regions": ["global"],
                "modalities": modalities,
                "capabilities": _build_capabilities(name, tier, modalities),
                "context": {"window": _context_window_for_tier(tier)},
                "pricing": _pricing_for_tier(tier),
                "ops_static": _build_ops_static(tier),
                "ops_dynamic": _build_ops_dynamic(tier, name),
                "priors": _build_priors(name),
                "evaluation": _build_evaluation(),
                "performance": perf,
                "benchmarks": _build_benchmarks(perf),
                "domains": _build_domains(name, tier, perf),
                "safety": _build_safety(tier),
                "routing": _routing_meta(tier == "Economy"),
                "verifier_fit": _build_verifier_fit(perf),
                # These fields are intentionally synthetic and are suitable
                # only for local development. Production feasibility rejects
                # them unless explicitly configured otherwise.
                "evidence": {
                    "source": "synthetic_development_fixture",
                    "eligible_for_auto_route": False,
                    "evaluated_task_families": [],
                },
            }
            registry.append(entry)
    return registry


# Built once at import time; treated as the live canonical registry for the
# process. In production, swap this for a periodically-refreshed snapshot
# (e.g. loaded from a config service / database) — see app/api/routes.py
# for where a reload hook would live.
MODEL_REGISTRY: List[Dict[str, Any]] = build_registry()
