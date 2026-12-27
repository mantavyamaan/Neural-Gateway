"""
FastAPI routes exposing the Neural Gateway as a service.

Endpoints:
    POST /artifacts      -> upload a file for a request, return its ID
    POST /route          -> run the full routing pipeline, return a RoutingDecision
    POST /execute        -> carry out a decision through OpenRouter
    POST /outcome         -> feed an observed outcome back into Bayesian priors
    GET  /models           -> list the canonical registry (summary view)
    GET  /models/{name}     -> full registry entry for one model
    GET  /health              -> liveness/readiness probe
    GET  /versions              -> current version stamps for every subsystem
"""

import threading
import anyio
from dataclasses import asdict
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Header, HTTPException, Depends, BackgroundTasks, Query, Request

from app.api.schemas import (
    ArtifactOut,
    ExecuteRequest,
    ExecutionPlanOut,
    ModelSummaryOut,
    OutcomeIn,
    RequestConstraintsIn,
    RouteRequest,
    RouteResponse,
    StageRouteOut,
    TenantContextIn,
    FeedbackRequest,
    TrainParserRequest,
)
from app.config import (
    CALIBRATION_VERSION,
    DEFAULT_ALLOWED_PROVIDERS,
    PARSER_VERSION,
    POLICY_VERSION,
    REGISTRY_VERSION,
    ROUTER_VERSION,
    SCORING_VERSION,
    TELEMETRY_SNAPSHOT_VERSION,
    ADMIN_API_KEY,
    ALLOW_SERVER_FILE_PATHS,
)
from app.core import artifact_store, plan_store
from app.core.artifact_inspection import inspect_artifacts
from app.core.execution import ModelUnavailable, NoAnswer, execute_plan
from app.core.formatting import format_decision_summary
from app.core.request_content import build_messages
from app.core.router import record_outcome, route
from app.core.scoring import HIGH_RISK
from app.core.database import get_all_models, get_model, upsert_model, delete_model, add_feedback
from app.models.schemas import RequestConstraints, TenantContext
import httpx

router = APIRouter()

# A threading lock to protect read-modify-write cycles in /outcome and /models.
# For multi-worker deployments, this should be a distributed lock or handled natively in SQL.
_write_lock = threading.Lock()
_parser_lock = threading.Lock()


def _require_admin(x_neural_gateway_admin_key: Optional[str] = Header(default=None)) -> None:
    """Protect mutable control-plane endpoints with a configured secret."""
    if not ADMIN_API_KEY:
        raise HTTPException(status_code=503, detail="Model mutation is disabled: NEURAL_GATEWAY_ADMIN_API_KEY is not configured")
    if x_neural_gateway_admin_key != ADMIN_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid administrative API key")


def _to_request_constraints(rc_in: Optional[RequestConstraintsIn]) -> RequestConstraints:
    if rc_in is None:
        rc = RequestConstraints()
    else:
        rc = RequestConstraints(**rc_in.model_dump())
    # Apply the NEURAL_GATEWAY_ALLOWED_PROVIDERS env-var default when the caller didn't
    # set its own filter. Per-request `allowed_providers` always wins.
    if rc.allowed_providers is None and DEFAULT_ALLOWED_PROVIDERS:
        rc.allowed_providers = list(DEFAULT_ALLOWED_PROVIDERS)
    return rc


def _to_tenant_context(tc_in: Optional[TenantContextIn]) -> TenantContext:
    if tc_in is None:
        return TenantContext()
    return TenantContext(**tc_in.model_dump())


def _strip_noise(record: Dict[str, Any]) -> Dict[str, Any]:
    # Trim per-model dumps from the response — callers only need the
    # primary + fallbacks + verifiers, not the full list of rejected or
    # simulated candidates. Removes:
    #   - confidence.win_probabilities  (Thompson-Sampling per-model dict)
    #   - pipeline_trace.feasibility_exclusions (rejected models + reason)
    #   - pipeline_trace.policy_exclusions      (policy-rejected models)
    # Counts (registry_models, after_pareto, etc.) stay for observability.
    scrubbed = dict(record)
    conf = scrubbed.get("confidence")
    if isinstance(conf, dict) and "win_probabilities" in conf:
        scrubbed["confidence"] = {k: v for k, v in conf.items() if k != "win_probabilities"}
    pt = scrubbed.get("pipeline_trace")
    if isinstance(pt, dict):
        scrubbed["pipeline_trace"] = {
            k: v for k, v in pt.items()
            if k not in ("feasibility_exclusions", "policy_exclusions")
        }
    return scrubbed


def _plan_to_out(plan) -> Optional[ExecutionPlanOut]:
    if plan is None:
        return None
    trace = {k: v for k, v in plan.trace.items() if k != "win_probabilities"}
    return ExecutionPlanOut(
        plan_id=plan.plan_id,
        plan_type=plan.plan_type,
        selected_model=plan.selected_model,
        stage_routes=[StageRouteOut(**asdict(sr)) for sr in plan.stage_routes],
        fallback_models=plan.fallback_models,
        verifier_models=plan.verifier_models,
        expected_latency_ms=plan.expected_latency_ms,
        expected_cost_usd=plan.expected_cost_usd,
        expected_quality=plan.expected_quality,
        confidence=plan.confidence,
        utility=plan.utility,
        confidence_margin=plan.confidence_margin,
        profile_used=plan.profile_used,
        explanation=plan.explanation,
        trace=trace,
        verification_strategy=plan.verification_strategy,
    )


@router.post("/artifacts", response_model=ArtifactOut, status_code=201)
async def upload_artifact(request: Request, name: str = Query(..., min_length=1, max_length=255)) -> ArtifactOut:
    """Store one file, sent as the raw request body, for a later /route or /execute call."""
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > artifact_store.MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail=f"The file is larger than {artifact_store.MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")

    def _store() -> ArtifactOut:
        saved = artifact_store.save(name, bytes(data))
        profile = inspect_artifacts(files=[saved.path])[0]
        return ArtifactOut(artifact_id=saved.artifact_id, name=saved.name, format=saved.format,
                           estimated_tokens=profile.estimated_tokens)

    try:
        return await anyio.to_thread.run_sync(_store)
    except artifact_store.ArtifactError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc


def _decide(payload: RouteRequest) -> plan_store.RoutedRequest:
    """Route a request and remember the decision, so that /execute can carry it out."""
    if payload.files and not ALLOW_SERVER_FILE_PATHS:
        raise HTTPException(
            status_code=400,
            detail="Server-local file paths are disabled; upload files to POST /artifacts and pass their `artifact_ids` instead.",
        )
    try:
        artifacts = artifact_store.load(payload.artifact_ids or [])
        paths = [*(a.path for a in artifacts), *(payload.files or [])]
        decision = route(
            prompt=payload.prompt,
            input_formats=payload.input_formats,
            estimated_tokens=payload.estimated_tokens,
            estimated_output_tokens=payload.estimated_output_tokens,
            artifact_hints=payload.artifact_hints,
            request_constraints=_to_request_constraints(payload.request_constraints),
            tenant_context=_to_tenant_context(payload.tenant_context),
            files=paths or None,
            profile_name=payload.profile_name,
            shadow_model=payload.shadow_model,
            registry=get_all_models(),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    routed = plan_store.RoutedRequest(request=payload, artifacts=artifacts, decision=decision)
    plan_store.remember(routed)
    return routed


@router.post("/route", response_model=RouteResponse)
def route_request(payload: RouteRequest) -> RouteResponse:
    decision = _decide(payload).decision
    return RouteResponse(
        abstain=decision.abstain,
        escalate_to_human=decision.escalate_to_human,
        selected_plan=_plan_to_out(decision.selected_plan),
        decision_record=_strip_noise(decision.decision_record),
        summary_text=format_decision_summary(decision),
    )


OPENROUTER_CHAT_URL = "https://openrouter.ai/api/v1/chat/completions"
# The provider or the model has a problem, so a backup model may still answer. Anything
# else (a wrong key, no credit, a malformed request) would fail the same way again.
_TRY_ANOTHER_MODEL = {404, 408, 429, 500, 502, 503, 504, 524, 529}


@router.post("/execute", tags=["neural_gateway-gateway"])
async def execute_route_proxy(payload: ExecuteRequest, x_openrouter_key: str = Header(...)):
    """Data Plane endpoint: carry out a plan against OpenRouter.

    With `plan_id`, exactly the plan that /route returned is run, on the same prompt, limits
    and files. Without it, the request is routed first.
    """
    if payload.plan_id:
        routed = plan_store.recall(payload.plan_id)
        if routed is None:
            raise HTTPException(status_code=410, detail="This plan has expired. Route the request again.")
        if routed.request.prompt != payload.prompt:
            raise HTTPException(status_code=409, detail="The prompt has changed since this plan was made. Route it again.")
    else:
        routed = await anyio.to_thread.run_sync(lambda: _decide(payload))

    decision, plan = routed.decision, routed.decision.selected_plan
    if decision.abstain or not plan:
        raise HTTPException(status_code=400, detail="Router abstained or no plan generated.")

    as_json = bool(decision.decision_record["task_summary"].get("requires_json"))
    messages = await anyio.to_thread.run_sync(lambda: build_messages(routed.request.prompt, routed.artifacts, as_json))

    async with httpx.AsyncClient(timeout=120.0) as client:
        async def call(model_name: str, chat: List[Dict[str, Any]], **options: Any) -> str:
            body: Dict[str, Any] = {"model": model_name, "messages": chat, **options}
            try:
                resp = await client.post(
                    OPENROUTER_CHAT_URL,
                    headers={
                        "Authorization": f"Bearer {x_openrouter_key}",
                        "HTTP-Referer": "https://neural_gateway-neural-gateway.local",
                    },
                    json=body,
                )
            except httpx.TransportError as exc:
                raise ModelUnavailable(type(exc).__name__) from exc
            if resp.status_code in _TRY_ANOTHER_MODEL:
                raise ModelUnavailable(f"OpenRouter error {resp.status_code}")
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail=f"OpenRouter Error: {resp.text}")
            data = resp.json()
            # OpenRouter can also report a provider's failure inside a 200 answer.
            content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content")
            if not content:
                raise ModelUnavailable(str((data.get("error") or {}).get("message") or "empty answer"))
            return content

        options: Dict[str, Any] = {}
        if as_json:
            options["response_format"] = {"type": "json_object"}
        if decision.decision_record["task_summary"].get("requires_web_search"):
            options["plugins"] = [{"id": "web"}]

        try:
            result = await execute_plan(plan, messages, ask=lambda m, chat: call(m, chat, **options), ask_reviewer=call)
        except NoAnswer as exc:
            raise HTTPException(status_code=502, detail=f"No model could answer. {exc}") from exc

    result["plan_id"] = plan.plan_id
    result["needs_human_check"] = decision.escalate_to_human or any(r["passed"] is not True for r in result["reviews"])
    return result


@router.post("/outcome", status_code=202)
def record_outcome_route(payload: OutcomeIn, _: None = Depends(_require_admin)) -> Dict[str, str]:
    with _write_lock:
        models = get_all_models()
        if not any(m["name"] == payload.model_name for m in models):
            raise HTTPException(status_code=404, detail=f"Unknown model: {payload.model_name}")
        record_outcome(
            registry=models,
            model_name=payload.model_name,
            task_family=payload.task_family,
            success=payload.success,
            quality_score=payload.quality_score,
            latency_ms=payload.latency_ms,
            cost_usd=payload.cost_usd,
            user_accepted=payload.user_accepted,
            safety_flagged=payload.safety_flagged,
        )
        updated_model = next((m for m in models if m["name"] == payload.model_name), None)
        if updated_model:
            upsert_model(updated_model)
    return {"status": "accepted"}


@router.get("/models", response_model=List[ModelSummaryOut])
def list_models() -> List[ModelSummaryOut]:
    return [
        ModelSummaryOut(
            name=str(m.get("name", "")),
            provider=str(m.get("provider", "")),
            tier=str(m.get("tier", "")),
            status=m.get("status", "unknown"),
            open_weight=m.get("open_weight", False),
            context_window=(m.get("context") or {}).get("window", 0),
            relative_cost_score=(m.get("pricing") or {}).get("relative_cost_score", 0.0),
            incident_status=(m.get("ops_dynamic") or {}).get("incident_status", "none"),
        )
        for m in get_all_models()
    ]


@router.get("/models/{name}")
def get_model_route(name: str) -> Dict[str, Any]:
    m = get_model(name)
    if not m:
        raise HTTPException(status_code=404, detail=f"Unknown model: {name}")
    return m


@router.post("/models", status_code=201)
def create_or_update_model(payload: Dict[str, Any] = Body(...), _: None = Depends(_require_admin)) -> Dict[str, str]:
    if "name" not in payload:
        raise HTTPException(status_code=400, detail="Model must have a 'name'")
    required_keys = ["provider", "tier", "ops_dynamic", "pricing", "context", "priors"]
    missing = [k for k in required_keys if k not in payload]
    if missing:
        raise HTTPException(status_code=400, detail=f"Missing required fields: {missing}")
    
    with _write_lock:
        upsert_model(payload)
    return {"status": "success", "message": f"Model {payload['name']} upserted."}


@router.delete("/models/{name}", status_code=204)
async def delete_model_route(name: str, _: None = Depends(_require_admin)) -> None:
    if not delete_model(name):
        raise HTTPException(status_code=404, detail=f"Unknown model: {name}")


@router.get("/health", tags=["meta"])
async def health_check():
    return {"status": "ok", "registry_models": len(get_all_models())}

# What kind of risk a domain brings, for examples that only name the domain.
_RISK_TYPES = {"medical": "regulated_advice", "legal": "regulated_advice", "finance": "regulated_advice",
               "security": "security_sensitive", "hrm": "pii_sensitive", "accounts": "operational"}


@router.post("/train_parser", tags=["neural_gateway-gateway"])
async def train_parser(payload: TrainParserRequest, background_tasks: BackgroundTasks):
    try:
        from app.core.embedding_parser import get_parser, _cached_parse
        
        parser = get_parser()
        
        new_example = {
            "text": payload.prompt,
            "primary_family": payload.primary_family,
            "domain": payload.domain,
            "risk_tier": payload.risk_tier,
            "complexity": payload.complexity,
            "risk_type": _RISK_TYPES.get(payload.domain, "standard"),
            "expected_output": "code" if payload.primary_family == "coding" else "free_text",
            "document_type": "generic",
            "decomposition_needed": False,
            "needs_verification": payload.risk_tier in HIGH_RISK
        }
        
        def _add():
            with _parser_lock:
                parser.add_example(new_example)
        
        background_tasks.add_task(_add)
            
        return {"status": "success", "message": "Example added and matrix rebuilt"}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/versions")
async def versions() -> Dict[str, str]:
    return {
        "router_version": ROUTER_VERSION,
        "parser_version": PARSER_VERSION,
        "policy_version": POLICY_VERSION,
        "scoring_version": SCORING_VERSION,
        "calibration_version": CALIBRATION_VERSION,
        "registry_version": REGISTRY_VERSION,
        "telemetry_snapshot_version": TELEMETRY_SNAPSHOT_VERSION,
    }


@router.post("/feedback")
async def submit_feedback(req: FeedbackRequest) -> Dict[str, str]:
    """Submit parser correction feedback to update the dynamic memory bank."""
    add_feedback(req.prompt, req.correct_family)
    return {"status": "success", "message": "Feedback integrated into memory bank"}
