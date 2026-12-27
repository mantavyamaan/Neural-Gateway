"""
Signal sync: what each model's public page says it is good at.

The benchmark figures that OpenRouter lists are already in the scores (see
app/core/openrouter_sync.py). This step adds, from two public sources:

  1. OpenRouter   -- the context length, and words in the model's description
  2. HuggingFace  -- the tags on the public page of an open-weight model

  - "long_context" is the context length on a log scale, from 0 for the shortest
    to 1 for the longest.
  - A word or a tag, like "coding", raises that skill by SIGNAL_BONUS. It says what
    a model is meant for, and not how good it is, so it never replaces a benchmark
    and never lowers a score.

A model is unlocked (eligible_for_auto_route = True) if a benchmark, a word or a
tag says something about its skills. Its context length alone is not enough.
Bayesian priors and evaluation state are never changed here.

Run standalone:  python scripts/run_benchmark_sync.py
Called by:       app/main.py, after the OpenRouter sync at every start.
"""

import json
import logging
import math
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Set

from app.core.database import bulk_upsert_models, get_all_models
from app.models.registry_builder import _build_benchmarks

logger = logging.getLogger("neural_gateway.benchmark_sync")

SIGNAL_BONUS = 0.05


# ---------------------------------------------------------------------------
# Utilities
# ---------------------------------------------------------------------------

def _safe_get(url: str, timeout: int = 15) -> Optional[bytes]:
    """HTTP GET with error handling. Returns raw bytes or None."""
    try:
        req = urllib.request.Request(
            url, headers={"User-Agent": "Neural Gateway-BenchmarkSync/1.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except Exception as exc:
        logger.warning("HTTP fetch failed for %s: %s", url, exc)
        return None


def _minmax_normalize(values: Dict[str, float]) -> Dict[str, float]:
    """Normalize to [0,1] using population min-max. Returns 0.5 if all identical."""
    if not values:
        return {}
    vmin = min(values.values())
    vmax = max(values.values())
    if abs(vmax - vmin) < 1e-9:
        return {k: 0.5 for k in values}
    return {k: (v - vmin) / (vmax - vmin) for k, v in values.items()}


# ---------------------------------------------------------------------------
# Source 1: OpenRouter Live API
# ---------------------------------------------------------------------------

KEYWORD_RULES: Dict[str, List[str]] = {
    # word in the name or the description -> the skills that it speaks for
    "code|coder|coding|codestral|software|devstral": ["coding", "agentic_tasks"],
    "math|maths|mathematics|mathematical": ["mathematics"],
    "reasoning|reasoner|thinking": ["reasoning", "scientific_reasoning", "mathematics"],
    "multilingual|translation|translate|languages": ["translation"],
    "vision|multimodal|visual": ["vision_understanding"],
}


def keyword_skills(text: str) -> Set[str]:
    """The skills that a description speaks for. Whole words only: "answer" is no sign of "swe"."""
    return {skill for words, skills in KEYWORD_RULES.items()
            if re.search(rf"\b(?:{words})\b", text, re.IGNORECASE) for skill in skills}


def fetch_openrouter_signals() -> Dict[str, Dict[str, Any]]:
    """For each model on OpenRouter: the log2 of its context length, and the skills its description names."""
    raw = _safe_get("https://openrouter.ai/api/v1/models")
    if not raw:
        logger.warning("OpenRouter signals: no data returned.")
        return {}
    try:
        data = json.loads(raw)
    except Exception:
        logger.warning("OpenRouter signals: failed to parse JSON.")
        return {}

    results: Dict[str, Dict[str, Any]] = {}
    for entry in data.get("data", []):
        mid = entry.get("id", "")
        if not mid or mid.startswith("openrouter/"):
            continue
        signals: Dict[str, Any] = {"skills": keyword_skills(f"{entry.get('name') or ''} {entry.get('description') or ''}")}
        if (entry.get("context_length") or 0) > 0:
            signals["context_log"] = math.log2(entry["context_length"])
        results[mid] = signals

    logger.info("OpenRouter signals: extracted data for %d models.", len(results))
    return results


# ---------------------------------------------------------------------------
# Source 2: HuggingFace Hub public model card tags
# ---------------------------------------------------------------------------

HF_TAG_MAP: Dict[str, str] = {
    "code": "coding",
    "coding": "coding",
    "code-generation": "coding",
    "math": "mathematics",
    "mathematics": "mathematics",
    "reasoning": "reasoning",
    "translation": "translation",
    "summarization": "summarization",
    "question-answering": "document_qa",
    "image-to-text": "vision_understanding",
    "automatic-speech-recognition": "audio_understanding",
    "text-to-image": "image_generation",
    "visual-question-answering": "vision_understanding",
}


def _huggingface_skills(hf_id: str) -> Set[str]:
    raw = _safe_get("https://huggingface.co/api/models/" + hf_id, timeout=6)
    try:
        meta = json.loads(raw or b"{}")
    except ValueError:
        return set()
    tags = [*(meta.get("tags") or []), meta.get("pipeline_tag")]
    return {HF_TAG_MAP[t.lower().strip()] for t in tags if t and t.lower().strip() in HF_TAG_MAP}


def fetch_huggingface_tags(hf_ids: List[str]) -> Dict[str, Set[str]]:
    """The skills that the public HuggingFace pages of open-weight models name. No key needed."""
    ids = sorted(set(hf_ids))
    with ThreadPoolExecutor(max_workers=8) as pool:
        found = dict(zip(ids, pool.map(_huggingface_skills, ids)))
    results = {hf_id: skills for hf_id, skills in found.items() if skills}
    if results:
        logger.info("HuggingFace Hub: tag data for %d models.", len(results))
    return results


# ---------------------------------------------------------------------------
# Domain score derivation
# ---------------------------------------------------------------------------

def _derive_domains(perf: Dict[str, float]) -> Dict[str, float]:
    """Derive domain expertise scores purely from performance scores."""
    def avg(*keys: str) -> Optional[float]:
        vals = [perf[k] for k in keys if k in perf]
        return round(sum(vals) / len(vals), 4) if vals else None

    domain_map = {
        "general":          avg("reasoning", "instruction_following", "summarization"),
        "software":         avg("coding", "reasoning", "instruction_following"),
        "legal":            avg("reasoning", "document_qa", "instruction_following"),
        "medical":          avg("scientific_reasoning", "reasoning", "document_qa"),
        "finance":          avg("mathematics", "reasoning", "table_understanding"),
        "science":          avg("scientific_reasoning", "mathematics", "reasoning"),
        "education":        avg("reasoning", "instruction_following", "summarization"),
        "customer_support": avg("instruction_following", "summarization", "reasoning"),
        "research":         avg("scientific_reasoning", "reasoning", "summarization"),
        "mathematics":      avg("mathematics", "scientific_reasoning", "reasoning"),
    }
    return {k: v for k, v in domain_map.items() if v is not None}


# ---------------------------------------------------------------------------
# Main sync entry point
# ---------------------------------------------------------------------------

def apply_signals(model: Dict[str, Any], skills: Set[str], long_context: Optional[float]) -> bool:
    """Add what the public pages say to one model's scores. Returns whether it may be picked now.

    The scores from before are kept in `performance_base`, so that running the sync again
    doesn't add the bonus twice.
    """
    base = model.setdefault("performance_base", dict(model.get("performance") or {}))
    evidence = model.setdefault("evidence", {})
    measured = set(evidence.get("measured_skills") or [])

    perf = dict(base)
    if long_context is not None:
        perf["long_context"] = round(long_context, 4)
    for skill in skills - measured:
        if skill in perf:
            perf[skill] = round(min(perf[skill] + SIGNAL_BONUS, 0.99), 3)

    model["performance"] = perf
    model["benchmarks"] = _build_benchmarks(perf)
    model["domains"] = {**(model.get("domains") or {}), **_derive_domains(perf)}
    known = bool(skills or measured)
    evidence["eligible_for_auto_route"] = known
    evidence["source"] = "live_benchmark_sync" if known else "unverified_provider_metadata"
    return known


def run_benchmark_sync() -> Dict[str, Any]:
    """Update every model that OpenRouter lists. Models added by hand are left as they are."""
    logger.info("=== Starting signal sync ===")

    signals = fetch_openrouter_signals()
    if not signals:
        logger.warning("OpenRouter could not be read. Sync aborted.")
        return {"status": "no_sources", "unlocked": 0, "skipped_no_data": 0}
    context = _minmax_normalize({k: v["context_log"] for k, v in signals.items() if "context_log" in v})

    registry = get_all_models()
    live = [m for m in registry if m["name"] in signals]
    hf_tags = fetch_huggingface_tags([m["hugging_face_id"] for m in live if m.get("hugging_face_id")])

    unlocked = 0
    for model in live:
        skills = signals[model["name"]]["skills"] | hf_tags.get(model.get("hugging_face_id") or "", set())
        unlocked += apply_signals(model, skills, context.get(model["name"]))
    bulk_upsert_models(live)

    summary = {
        "status":          "complete",
        "total_models":    len(registry),
        "unlocked":        unlocked,
        "skipped_no_data": len(live) - unlocked,
        "sources_active":  1 + bool(hf_tags),
    }
    logger.info("=== Signal sync complete === Unlocked: %d | No data: %d | Sources: %d/2",
                unlocked, summary["skipped_no_data"], summary["sources_active"])
    return summary
