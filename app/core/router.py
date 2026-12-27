"""
Neural Gateway — main orchestration.

route() is the single entry point: it runs the full staged pipeline
(parse -> feasibility -> policy -> Bayesian quality -> Pareto reduction ->
utility scoring -> confidence estimation -> plan generation -> escalation
ladder) and returns a complete, auditable RoutingDecision.

record_outcome() is the learning hook: it feeds observed outcomes back
into a model's Bayesian priors so future routing improves over time.
"""

import hashlib
import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.config import (
    CONFIDENCE_ESCALATE_THRESHOLD,
    CONFIDENCE_HIGH_THRESHOLD,
    PARSER_ESCALATE_THRESHOLD,
    REGISTRY_VERSION,
    ROUTER_VERSION,
)
from app.core.feasibility import feasibility_filter
from app.core.planning import (
    choose_verifier_models,
    generate_multi_stage_plan,
    generate_single_model_plan,
    limits,
    plan_quality,
    within_limits,
)
from app.core.policy import apply_policy_to_models, evaluate_policy
from app.core.scoring import (
    AUTO_PROFILE,
    HIGH_RISK,
    WEIGHT_PROFILES,
    attach_contextual_quality,
    choose_effective_profile,
    compute_utilities,
    estimate_confidence,
    pareto_frontier,
)
from app.core.semantic_parser import parse_task_request
from app.core.database import get_all_models
from app.models.schemas import RequestConstraints, RoutingDecision, TaskFeatures, TenantContext


def route(
    prompt: str,
    input_formats: Optional[List[str]] = None,
    estimated_tokens: int = 2000,
    estimated_output_tokens: Optional[int] = None,
    artifact_hints: Optional[List[Dict[str, Any]]] = None,
    request_constraints: Optional[RequestConstraints] = None,
    tenant_context: Optional[TenantContext] = None,
    files: Optional[List[str]] = None,
    profile_name: str = AUTO_PROFILE,
    registry: Optional[List[Dict[str, Any]]] = None,
    shadow_model: Optional[str] = None,
) -> RoutingDecision:
    """Main entry point for the Neural Gateway. Returns a complete RoutingDecision.

    `profile_name` is one of WEIGHT_PROFILES, or "auto" to let the kind of task decide.
    Without `estimated_output_tokens`, the length of the answer is estimated from the task.
    """
    if profile_name != AUTO_PROFILE and profile_name not in WEIGHT_PROFILES:
        raise ValueError(f"Unknown profile '{profile_name}'. Use one of: {', '.join([AUTO_PROFILE, *WEIGHT_PROFILES])}.")
    start_time = time.time()
    decision_id = str(uuid.uuid4())
    registry = registry if registry is not None else get_all_models()

    # ---- 1-2. Parse the request / build canonical task representation ----
    task = parse_task_request(
        prompt=prompt,
        input_formats=input_formats,
        estimated_tokens=estimated_tokens,
        estimated_output_tokens=estimated_output_tokens,
        artifact_hints=artifact_hints,
        request_constraints=request_constraints,
        tenant_context=tenant_context,
        files=files,
    )

    # The size and the limits that the decision was made with, for whoever reads the record
    sizes = {
        "estimated_tokens": task.estimated_tokens,
        "estimated_output_tokens": task.estimated_output_tokens,
        "max_cost_usd": task.request_constraints.max_cost_usd,
        "max_latency_ms": task.request_constraints.max_latency_ms,
    }

    # ---- 3. Feasibility filtering ----
    feasible, feasibility_reasons = feasibility_filter(task, registry)
    if not feasible:
        return RoutingDecision(
            selected_plan=None, abstain=True, escalate_to_human=True,
            decision_record={
                "decision_id": decision_id,
                "status": "no_feasible_models",
                "feasibility_reasons": feasibility_reasons,
                "limits": sizes,
                "task_summary": {
                    "primary_family": task.primary_family,
                    "domain": task.domain,
                    "required_formats": task.required_formats,
                },
                "router_version": ROUTER_VERSION,
                "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                "elapsed_ms": (time.time() - start_time) * 1000,
            },
        )

    # ---- 4. Governance policy ----
    policy = evaluate_policy(task)
    if policy.must_abstain:
        return RoutingDecision(
            selected_plan=None, abstain=True, escalate_to_human=False,
            decision_record={
                "decision_id": decision_id,
                "status": "policy_abstain",
                "deny_reason": policy.deny_reason,
                "policy_notes": policy.notes,
                "router_version": ROUTER_VERSION,
                "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                "elapsed_ms": (time.time() - start_time) * 1000,
            },
        )

    gated, policy_reasons = apply_policy_to_models(task, policy, feasible)
    if not gated:
        return RoutingDecision(
            selected_plan=None, abstain=True, escalate_to_human=True,
            decision_record={
                "decision_id": decision_id,
                "status": "no_models_after_policy",
                "feasibility_reasons": feasibility_reasons,
                "policy_reasons": policy_reasons,
                "policy_notes": policy.notes,
                "router_version": ROUTER_VERSION,
                "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                "elapsed_ms": (time.time() - start_time) * 1000,
            },
        )

    # ---- 5. Contextual Bayesian quality ----
    enriched = attach_contextual_quality(gated, task)

    # ---- 6. Pareto reduction (with top-3 floor) ----
    frontier = pareto_frontier(enriched, task, eps=0.02)
    if len(frontier) < 3 and len(enriched) >= 3:
        # Use name-based lookup — avoids fragile dict identity comparison
        # (compute_utilities does model.copy() so object identity may differ)
        frontier_names = {m["name"] for m in frontier}
        remaining = [m for m in enriched if m["name"] not in frontier_names]
        remaining.sort(key=lambda m: m["q"]["runtime_adjusted_mean"], reverse=True)
        frontier.extend(remaining[:3 - len(frontier)])

    # ---- 7. Utility scoring ----
    effective_profile = choose_effective_profile(task, profile_name)
    frontier_names = {m["name"] for m in frontier}
    all_scored = compute_utilities(enriched, task, effective_profile, shortlist=frontier_names)
    scored = [m for m in all_scored if m["name"] in frontier_names]

    # ---- 8. Confidence estimation ----
    confidence_data = estimate_confidence(scored, task, effective_profile)

    # The primary is always the highest expected-utility model. Thompson
    # sampling quantifies uncertainty around that decision; it does not use a
    # different scoring formula to choose a contradictory primary.
    if not scored:
        # All frontier models were filtered by compute_utilities — abstain conservatively
        return RoutingDecision(
            selected_plan=None, abstain=True, escalate_to_human=True,
            decision_record={
                "decision_id": decision_id,
                "status": "no_scoreable_models",
                "router_version": ROUTER_VERSION,
                "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                "elapsed_ms": (time.time() - start_time) * 1000,
            },
        )
    primary_model = scored[0]
    selected_win_probability = confidence_data["win_probabilities"].get(primary_model["name"], 0.0)
    other_probabilities = [
        p for name, p in confidence_data["win_probabilities"].items()
        if name != primary_model["name"]
    ]
    selected_margin = selected_win_probability - max(other_probabilities, default=0.0)
    confidence_data["selected_model"] = primary_model["name"]
    confidence_data["selected_confidence"] = selected_win_probability
    confidence_data["selected_margin"] = selected_margin
    fallback_models = [m for m in scored if m["name"] != primary_model["name"]][:3]

    # ---- Cascade routing ----
    # An easy, low-risk task tries a small model first, with the pick behind it. The
    # confidence stays the one of the pick: it says how sure the router is about its best model.
    cascade_strategy = None
    pick = primary_model
    cheap = _cheap_first(all_scored, pick, task)
    backups = _cascade_backups(cheap, [pick, *fallback_models], task) if cheap else []
    if backups:
        cascade_strategy = ("ast_execution" if task.primary_family == "coding"
                            else "json_schema" if task.requires_json else "non_empty")
        primary_model, fallback_models = cheap, backups

    # ---- Verifier planning ----
    verifier_models = choose_verifier_models(
        all_models=gated,
        verifier_types=policy.require_verifier_types,
        selected_model_name=primary_model["name"],
        task=task,
        max_verifiers=2,
    )

    # ---- 9. Execution plan generation ----
    single_plan = generate_single_model_plan(
        model=primary_model, task=task, confidence_data=confidence_data,
        verifier_models=verifier_models, policy=policy,
        fallback_models=fallback_models, profile_name=effective_profile,
    )
    plan = single_plan
    if not task.request_constraints.must_use_single_model and len(task.required_stages) >= 2:
        multi_plan = generate_multi_stage_plan(
            models=all_scored, task=task, confidence_data=confidence_data,
            verifier_models=verifier_models, policy=policy,
            profile_name=effective_profile,
        )
        # Compare both plans on the same thing: how good they are at each step.
        alone = plan_quality([primary_model] * len(task.required_stages), task)
        if (multi_plan and within_limits(multi_plan, task)
                and multi_plan.explanation["stage_quality"] >= alone + 0.03):
            plan = multi_plan

    if cascade_strategy:
        plan.plan_type = "cascade"
        plan.verification_strategy = cascade_strategy
        plan.explanation["cascade_note"] = (
            f"{primary_model['name']} is tried first because it costs less. If its answer fails the check, "
            f"{fallback_models[0]['name']} answers. The confidence is about {pick['name']}, the best-scoring model.")

    # Reviews are left out of a plan when they don't fit in its limits. If a rule asked for
    # them, a person has to look instead.
    review_missing = bool(policy.require_verifier_types) and not plan.verifier_models
    if review_missing:
        plan.explanation["review_note"] = "No review fits in the limits of this request, so a person should check the answer."

    # Never return an executable plan that breaks its hard limits.
    rc = task.request_constraints
    if not within_limits(plan, task):
        return RoutingDecision(
            selected_plan=None,
            abstain=True,
            escalate_to_human=True,
            decision_record={
                "decision_id": decision_id,
                "status": "plan_exceeds_hard_constraints",
                "router_version": ROUTER_VERSION,
                "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                "elapsed_ms": (time.time() - start_time) * 1000,
                "task_summary": {
                    "primary_family": task.primary_family,
                    "domain": task.domain,
                    "complexity": task.complexity,
                },
                "plan_constraints": {
                    "expected_cost_usd": plan.expected_cost_usd,
                    "expected_latency_ms": plan.expected_latency_ms,
                    "max_cost_usd": rc.max_cost_usd,
                    "budget_remaining_usd": task.tenant_context.budget_remaining_usd,
                    "max_latency_ms": rc.max_latency_ms,
                },
            },
        )

    # ---- 10. When to ask a person ----
    # Low confidence only flags the pick. The router never abstains because of it.
    # A cascade is an easy, low-risk task that starts with a small model on purpose, and has
    # its answer checked with a better model behind it. So there only the caller's own limit counts.
    needed = 0.0 if plan.plan_type == "cascade" else CONFIDENCE_ESCALATE_THRESHOLD
    if task.risk_tier in HIGH_RISK:
        needed = max(needed, CONFIDENCE_HIGH_THRESHOLD)
    needed = max(needed, task.request_constraints.min_confidence)
    escalate = (policy.must_escalate or review_missing or selected_win_probability < needed
                or task.parser_confidence < PARSER_ESCALATE_THRESHOLD)

    # ---- Shadow routing hook ----
    shadow_info = None
    if shadow_model:
        shadow_candidates = [m for m in all_scored if m["name"] == shadow_model]
        if shadow_candidates:
            shadow_info = {
                "shadow_model": shadow_model,
                "shadow_utility": shadow_candidates[0]["u"]["expected_utility"],
                "shadow_quality": shadow_candidates[0]["q"]["runtime_adjusted_mean"],
            }

    # ---- 11. Final decision record ----
    elapsed_ms = (time.time() - start_time) * 1000
    decision_record = {
        "decision_id": decision_id,
        "status": "routed",
        "router_version": ROUTER_VERSION,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "elapsed_ms": elapsed_ms,
        "task_summary": {
            "primary_family": task.primary_family,
            "secondary_families": task.secondary_families,
            "domain": task.domain,
            "risk_tier": task.risk_tier,
            "risk_type": task.risk_type,
            "complexity": task.complexity,
            "workflow_profile": task.workflow_profile,
            "required_stages": task.required_stages,
            "expected_output": task.expected_output,
            "requires_json": task.requires_json,
            "requires_ocr": task.requires_ocr,
            "requires_web_search": task.requires_web_search,
            "requires_citations": task.requires_citations,
            "requires_verifier": task.requires_verifier,
            "parser_confidence": task.parser_confidence,
            "conflict_flags": task.conflict_flags,
            "detected_languages": task.detected_languages,
            "total_file_size_bytes": task.total_file_size_bytes,
            "inferred_topics": [a.inferred_topic for a in task.artifacts if a.inferred_topic],
            "ambiguity_score": task.ambiguity_score,
            "decomposition_needed": task.decomposition_needed,
        },
        "limits": sizes,
        "pipeline_trace": {
            "registry_models": len(registry),
            "feasible_after_filter": len(feasible),
            "feasibility_exclusions": feasibility_reasons,
            "policy_exclusions": policy_reasons,
            "after_policy": len(gated),
            "after_pareto": len(frontier),
            "scored_candidates": len(scored),
            "profile_used": effective_profile,
            "policy_notes": policy.notes,
            "policy_verifier_types": policy.require_verifier_types,
        },
        "confidence": {
            "top_confidence": selected_win_probability,
            "margin": selected_margin,
            "winning_model": pick["name"],
            "win_probabilities": confidence_data["win_probabilities"],
            "min_confidence_threshold": needed,
        },
        "selected_plan_id": plan.plan_id,
        "selected_plan_type": plan.plan_type,
        "escalate_to_human": escalate,
        "abstain": False,
        "shadow_routing": shadow_info,
        "observability": {
            "routing_latency_ms": elapsed_ms,
            "models_evaluated": len(scored),
            "confidence_sims": confidence_data["n_simulations"],
        },
        "learning_hook": {
            "outcome_pending": True,
            "primary_model": primary_model["name"],
            "task_family": task.primary_family,
            "domain": task.domain,
            "confidence": selected_win_probability,
            "note": "Record authenticated execution outcomes to update priors via Bayesian learning.",
        },
    }

    hash_input = json.dumps({
        "prompt_hash": hashlib.sha256(prompt.encode()).hexdigest()[:16],
        "task_family": task.primary_family,
        "domain": task.domain,
        "profile": effective_profile,
        "feasible_models": sorted([m["name"] for m in feasible]),
        "registry_version": REGISTRY_VERSION,
    }, sort_keys=True)
    decision_record["reproducibility_hash"] = hashlib.sha256(hash_input.encode()).hexdigest()[:24]

    return RoutingDecision(
        selected_plan=plan,
        abstain=False,
        escalate_to_human=escalate,
        decision_record=decision_record,
    )


# Small models that are good enough to try first on an easy task.
CHEAP_FIRST = ("gemini-2.5-flash", "llama-3.1-8b", "llama-3.2-3b")


def _cost(model: Dict[str, Any]) -> float:
    return model["u"]["est_cost_usd"]


def _cheap_first(models: List[Dict[str, Any]], pick: Dict[str, Any], task: TaskFeatures) -> Optional[Dict[str, Any]]:
    """The small model to try before the pick, or None if there is nothing to gain from it."""
    if task.complexity != "low" or task.risk_tier != "low" or len(task.required_stages) > 1:
        return None
    small = [m for m in models if any(c in m["name"].lower() for c in CHEAP_FIRST) and _cost(m) < _cost(pick)]
    return small[0] if small else None


def _cascade_backups(cheap: Dict[str, Any], others: List[Dict[str, Any]], task: TaskFeatures) -> List[Dict[str, Any]]:
    """Up to three backups that still fit in the limits after the small model has had its try."""
    max_cost, max_latency = limits(task)
    return [m for m in others if m["name"] != cheap["name"] and _cost(cheap) + _cost(m) <= max_cost
            and cheap["u"]["est_latency_ms"] + m["u"]["est_latency_ms"] <= max_latency][:3]


# What a new belief about one kind of task is worth, in outcomes: as much as the ones that
# every model starts with (see _build_priors in app/models/registry_builder.py).
NEW_PRIOR_STRENGTH = 15.0


def record_outcome(
    registry: List[Dict[str, Any]],
    model_name: str,
    task_family: str,
    success: bool,
    quality_score: float = 0.0,
    latency_ms: float = 0.0,
    cost_usd: float = 0.0,
    user_accepted: bool = True,
    safety_flagged: bool = False,
) -> None:
    """Update model evaluation state and Bayesian priors from an observed outcome.

    NOTE: mutates `registry` in place. Callers using the shared in-process
    MODEL_REGISTRY should hold an appropriate lock in multi-threaded/async
    contexts (see app/api/routes.py for the FastAPI-level lock).
    """
    for model in registry:
        if model["name"] == model_name:
            # Clamp quality_score to [0,1] to keep the Beta posterior valid
            quality_score = max(0.0, min(1.0, quality_score))
            ev = model["evaluation"]
            ev["samples"] += 1
            ev["quality_sum"] += quality_score
            ev["latency_sum_ms"] += latency_ms
            ev["cost_sum"] += cost_usd
            ev["last_updated"] = datetime.now(timezone.utc).isoformat()
            if success:
                ev["wins"] += 1
            else:
                ev["losses"] += 1
            if user_accepted:
                ev["user_acceptance_sum"] += 1.0
            if safety_flagged:
                ev["safety_flags"] += 1
            # Update family-specific and global priors once per observation.
            # Quality is a bounded soft signal, while success remains the
            # dominant outcome label.
            observation = 0.7 * float(bool(success)) + 0.3 * quality_score
            fam_prior = model["priors"]["task_family"].get(task_family)
            if fam_prior:
                fam_prior["alpha"] += observation
                fam_prior["beta"] += 1.0 - observation
                # Decay to prevent stale priors dominating
                if fam_prior["alpha"] + fam_prior["beta"] > 200:
                    fam_prior["alpha"] = max(fam_prior["alpha"] * 0.95, 1.0)
                    fam_prior["beta"] = max(fam_prior["beta"] * 0.95, 1.0)
            else:
                # A new belief starts from what is known about the model overall, so that
                # one outcome moves it a little and doesn't decide it.
                overall = model["priors"]["global"]
                mean = overall["alpha"] / (overall["alpha"] + overall["beta"])
                model["priors"]["task_family"][task_family] = {
                    "alpha": NEW_PRIOR_STRENGTH * mean + observation,
                    "beta": NEW_PRIOR_STRENGTH * (1.0 - mean) + 1.0 - observation,
                }
            # Always update global prior so it stays current
            g = model["priors"].get("global")
            if g:
                g["alpha"] += observation
                g["beta"] += 1.0 - observation
                if g["alpha"] + g["beta"] > 500:
                    g["alpha"] = max(g["alpha"] * 0.97, 1.0)
                    g["beta"] = max(g["beta"] * 0.97, 1.0)
            break
    else:
        # Loop completed without break — model not found in registry
        import logging as _logging
        _logging.getLogger("neural_gateway.router").warning(
            f"record_outcome: model '{model_name}' not found in registry — "
            "Bayesian prior NOT updated. Check that model names match the full "
            "OpenRouter ID (e.g. 'openai/gpt-4o', not 'gpt-4o')."
        )
