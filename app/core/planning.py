"""
Execution Plan Generation.

Builds the complete execution strategy for a routing decision: either a
single-model plan or, for multi-stage workflows (OCR -> document QA,
audio -> summarization, etc.), a per-stage specialized plan. Also selects
verifier models independent of the primary model selection.
"""

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

from app.config import ROUTER_VERSION, PARSER_VERSION, POLICY_VERSION, SCORING_VERSION, REGISTRY_VERSION
from app.core.scoring import (
    estimate_request_cost_usd,
    estimate_request_latency_ms,
    runtime_health_score,
    stage_fit,
)
from app.models.schemas import ExecutionPlan, PolicyDecision, StageRoute, TaskFeatures


VERDICT_TOKENS = 300  # a review is a short verdict


def review_estimate(model: Dict[str, Any], task: TaskFeatures) -> Tuple[float, float]:
    """The cost and the time of one review: the verifier reads the request, its files and the answer."""
    cost = estimate_request_cost_usd(model, task.estimated_tokens + task.estimated_output_tokens, VERDICT_TOKENS)
    dyn = model["ops_dynamic"]
    return cost, dyn["recent_latency_ms"] + VERDICT_TOKENS / (dyn.get("tokens_per_sec") or 80.0) * 1000.0


def choose_verifier_models(
    all_models: List[Dict[str, Any]],
    verifier_types: List[str],
    selected_model_name: Optional[str],
    task: TaskFeatures,
    max_verifiers: int = 2,
) -> List[Dict[str, Any]]:
    """Select verifiers for the required checks, excluding the primary model.

    A verifier should judge at least as well as the model that it checks. Of those that do,
    the ones that review this request for the least come first, then the others, best first.
    """
    if not verifier_types:
        return []

    def fit(model: Dict[str, Any]) -> float:
        return round(float(np.mean([model.get("verifier_fit", {}).get(vt, 0.5) for vt in verifier_types])), 3)

    needed = max((fit(m) for m in all_models if m["name"] == selected_model_name), default=1.0)

    def order(model: Dict[str, Any]) -> Tuple[float, float]:
        return -min(fit(model), needed), review_estimate(model, task)[0]

    return sorted((m for m in all_models if m["name"] != selected_model_name), key=order)[:max_verifiers]


def limits(task: TaskFeatures) -> Tuple[float, float]:
    """The most that a plan may cost in dollars, and the longest that it may take in ms."""
    rc = task.request_constraints
    budgets = [b for b in (rc.max_cost_usd, task.tenant_context.budget_remaining_usd) if b is not None]
    return min(budgets, default=float("inf")), rc.max_latency_ms if rc.max_latency_ms is not None else float("inf")


def within_limits(plan: ExecutionPlan, task: TaskFeatures) -> bool:
    max_cost, max_latency = limits(task)
    return plan.expected_cost_usd <= max_cost and plan.expected_latency_ms <= max_latency


def _fit_reviews(verifiers: List[Dict[str, Any]], task: TaskFeatures, cost: float,
                 latency: float) -> Tuple[List[Dict[str, Any]], float, float]:
    """The reviews that fit in the limits of the request, with the new cost and time of the plan."""
    max_cost, max_latency = limits(task)
    kept = []
    for v in verifiers:
        v_cost, v_latency = review_estimate(v, task)
        if cost + v_cost > max_cost or latency + v_latency > max_latency:
            continue
        cost, latency = cost + v_cost, latency + v_latency
        kept.append(v)
    return kept, cost, latency


def stage_quality(model: Dict[str, Any], stage_name: str, task: TaskFeatures) -> float:
    """How good a model is at one step, adjusted for how it is running."""
    return 0.80 * stage_fit(model, stage_name, task) + 0.20 * runtime_health_score(model)


def plan_quality(models: List[Dict[str, Any]], task: TaskFeatures) -> float:
    """The average quality over the steps of a task, when models[i] does step i."""
    return float(np.mean([stage_quality(m, stage, task) for m, stage in zip(models, task.required_stages)]))


def select_best_for_stage(
    models: List[Dict[str, Any]],
    stage_name: str,
    task: TaskFeatures,
) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    if not models:
        return None, []
    # Of equally good models, the one with the higher utility (first in the list) wins.
    scored = [(m, stage_quality(m, stage_name, task)) for m in models]
    scored.sort(key=lambda x: x[1], reverse=True)
    best = scored[0][0]
    fallbacks = [s[0] for s in scored[1:3]]
    return best, fallbacks


def generate_multi_stage_plan(
    models: List[Dict[str, Any]],
    task: TaskFeatures,
    confidence_data: Dict[str, Any],
    verifier_models: List[Dict[str, Any]],
    policy: PolicyDecision,
    profile_name: str,
) -> Optional[ExecutionPlan]:
    """A plan that gives each step to the model that is best at it. None if one model is best at all."""
    if len(task.required_stages) < 2:
        return None
    chosen = [select_best_for_stage(models, stage, task) for stage in task.required_stages]
    if len({best["name"] for best, _ in chosen if best}) < 2:
        return None

    # The first step reads the whole request with its files. Each later one reads the prompt
    # and the result of the step before (see app/core/execution.py). Every step writes a full
    # result, and is counted as long as the answer.
    n_stages = len(task.required_stages)
    prompt_tokens = max(task.estimated_tokens - sum(a.estimated_tokens for a in task.artifacts), 1)

    stage_routes: List[StageRoute] = []
    total_latency = 0.0
    total_cost = 0.0
    stage_utilities: List[float] = []

    for i, (stage_name, (best, fallbacks)) in enumerate(zip(task.required_stages, chosen)):
        # Each stage has its own full TTFT — do NOT divide by n_stages
        s_latency = estimate_request_latency_ms(best, task)
        tokens_in = task.estimated_tokens if i == 0 else prompt_tokens + task.estimated_output_tokens
        s_cost = estimate_request_cost_usd(best, tokens_in, task.estimated_output_tokens)
        total_latency += s_latency
        total_cost += s_cost
        stage_utilities.append(best["u"]["expected_utility"])
        stage_routes.append(StageRoute(
            stage_id=i + 1,
            stage_name=stage_name,
            selected_model=best["name"],
            fallback_models=[fb["name"] for fb in fallbacks],
            verifier_models=[],
            stage_confidence=confidence_data.get("selected_confidence", confidence_data["top_confidence"]),
            expected_latency_ms=s_latency,
            expected_cost_usd=s_cost,
            explanation=f"Stage '{stage_name}' assigned to {best['name']} (best stage fit).",
        ))

    final_verifiers, total_cost, total_latency = _fit_reviews(verifier_models, task, total_cost, total_latency)
    stage_routes[-1].verifier_models = [v["name"] for v in final_verifiers]

    expected_quality = float(np.mean([best["q"]["runtime_adjusted_mean"] for best, _ in chosen]))
    utility = float(np.mean(stage_utilities)) if stage_utilities else 0.0

    return ExecutionPlan(
        plan_id=str(uuid.uuid4())[:12],
        plan_type="multi_stage",
        selected_model=None,
        stage_routes=stage_routes,
        fallback_models=[],
        verifier_models=[v["name"] for v in final_verifiers],
        expected_latency_ms=total_latency,
        expected_cost_usd=total_cost,
        expected_quality=expected_quality,
        confidence=confidence_data.get("selected_confidence", confidence_data.get("top_confidence", 0.0)),
        utility=utility,
        confidence_margin=confidence_data.get("selected_margin", confidence_data.get("margin", 0.0)),
        profile_used=profile_name,
        explanation={
            "plan_type": "multi_stage",
            "stage_assignments": [
                {"stage": sr.stage_name, "model": sr.selected_model} for sr in stage_routes
            ],
            "task_family": task.primary_family,
            "domain": task.domain,
            "risk_tier": task.risk_tier,
            "workflow_profile": task.workflow_profile,
            "verifiers_attached": [v["name"] for v in final_verifiers],
            "verifier_types": policy.require_verifier_types,
            "policy_notes": policy.notes,
            "stage_quality": plan_quality([best for best, _ in chosen], task),
            "note": "Per-stage specialization; sequential latency is additive.",
        },
        trace={
            "router_version": ROUTER_VERSION,
            "scoring_version": SCORING_VERSION,
            "parser_version": PARSER_VERSION,
            "policy_version": POLICY_VERSION,
            "registry_version": REGISTRY_VERSION,
            "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        },
    )


def generate_single_model_plan(
    model: Dict[str, Any],
    task: TaskFeatures,
    confidence_data: Dict[str, Any],
    verifier_models: List[Dict[str, Any]],
    policy: PolicyDecision,
    fallback_models: List[Dict[str, Any]],
    profile_name: str,
) -> ExecutionPlan:
    est_latency = estimate_request_latency_ms(model, task)
    est_cost = estimate_request_cost_usd(model, task.estimated_tokens, task.estimated_output_tokens)
    stage_routes = []
    n_stages = max(len(task.required_stages), 1)

    for i, stage_name in enumerate(task.required_stages):
        stage_routes.append(StageRoute(
            stage_id=i + 1,
            stage_name=stage_name,
            selected_model=model["name"],
            fallback_models=[fb["name"] for fb in fallback_models[:2]],
            verifier_models=[],
            stage_confidence=confidence_data.get("selected_confidence", confidence_data["top_confidence"]),
            expected_latency_ms=est_latency / n_stages,
            expected_cost_usd=est_cost / n_stages,
            explanation=f"Stage '{stage_name}' handled by {model['name']}.",
        ))

    final_verifiers, est_cost, est_latency = _fit_reviews(verifier_models, task, est_cost, est_latency)
    if stage_routes:
        stage_routes[-1].verifier_models = [v["name"] for v in final_verifiers]

    return ExecutionPlan(
        plan_id=str(uuid.uuid4())[:12],
        plan_type="single_model",
        selected_model=model["name"],
        stage_routes=stage_routes,
        fallback_models=[fb["name"] for fb in fallback_models[:3]],
        verifier_models=[v["name"] for v in final_verifiers],
        expected_latency_ms=est_latency,
        expected_cost_usd=est_cost,
        expected_quality=model["q"]["runtime_adjusted_mean"],
        confidence=confidence_data.get("selected_confidence", confidence_data.get("top_confidence", 0.0)),
        utility=model["u"]["expected_utility"],
        confidence_margin=confidence_data.get("selected_margin", confidence_data.get("margin", 0.0)),
        profile_used=profile_name,
        explanation={
            "primary_model": model["name"],
            "provider": model["provider"],
            "tier": model["tier"],
            "task_family": task.primary_family,
            "domain": task.domain,
            "risk_tier": task.risk_tier,
            "workflow_profile": task.workflow_profile,
            "stages": task.required_stages,
            "verifiers_attached": [v["name"] for v in final_verifiers],
            "verifier_types": policy.require_verifier_types,
            "policy_notes": policy.notes,
            "quality_breakdown": {
                "family_fit": model["q"]["family_fit"],
                "workflow_fit": model["q"]["workflow_fit"],
                "domain_fit": model["q"]["domain_fit"],
                "runtime_fit": model["q"]["runtime_fit"],
                "contextual_mean": model["q"]["contextual_mean"],
                "runtime_adjusted_mean": model["q"]["runtime_adjusted_mean"],
            },
            "sla_check": {
                "estimated_latency_ms": est_latency,
                "estimated_cost_usd": est_cost,
                "max_latency_budget_ms": task.request_constraints.max_latency_ms,
                "max_cost_budget_usd": task.request_constraints.max_cost_usd,
                "within_latency_sla": (
                    task.request_constraints.max_latency_ms is None
                    or est_latency <= task.request_constraints.max_latency_ms
                ),
                "within_cost_sla": (
                    task.request_constraints.max_cost_usd is None
                    or est_cost <= task.request_constraints.max_cost_usd
                ),
            },
        },
        trace={
            "router_version": ROUTER_VERSION,
            "parser_version": PARSER_VERSION,
            "policy_version": POLICY_VERSION,
            "scoring_version": SCORING_VERSION,
            "registry_version": REGISTRY_VERSION,
            "timestamp_utc": datetime.now(timezone.utc).isoformat(),
            "confidence_simulations": confidence_data["n_simulations"],
            "win_probabilities": confidence_data["win_probabilities"],
        },
    )
