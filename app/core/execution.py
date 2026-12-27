"""
Carries out an ExecutionPlan.

  single_model -> ask the chosen model; if its provider fails, the next backup answers
  cascade      -> ask the cheap model, check the answer locally, escalate if it fails
  multi_stage  -> run the stages in order, each one reading the result before it

If the plan has verifier models, they then review the answer. The reviews never
change it: they are returned with it, and a problem or an unclear review flags
the answer for a person to check.

This module knows nothing about HTTP. `ask` is the function that calls a model.
"""

from typing import Any, Awaitable, Callable, Dict, List, Optional

from app.core.verifiers import SchemaVerifier, local_check
from app.models.schemas import ExecutionPlan

Message = Dict[str, Any]
Ask = Callable[[str, List[Message]], Awaitable[str]]


class ModelUnavailable(Exception):
    """This model can't answer now, but another one might."""


class NoAnswer(Exception):
    """Every model in the plan was tried."""


STAGE_TASKS = {
    "ocr": "Read the attached document and write out all of its text and tables exactly.",
    "audio": "Listen to the attached recording and write down what is said and who says it, as far as you can tell.",
    "document_qa": "Use the document text to do what the request asks.",
    "summarization": "Write the summary that the request asks for.",
}


async def _first_available(models: List[str], messages: List[Message], ask: Ask) -> tuple[str, str]:
    problems = []
    for model in models:
        try:
            return model, await ask(model, messages)
        except ModelUnavailable as exc:
            problems.append(f"{model}: {exc}")
    raise NoAnswer("; ".join(problems))


def _stage_messages(messages: List[Message], stage: str, number: int, total: int, before: Optional[str]) -> List[Message]:
    job = STAGE_TASKS.get(stage, "Do what the request asks.")
    text = f"This is step {number} of {total} ({stage}). {job}"
    if number < total:
        text += " Another model does the next step with your result, so give only the result of this step."
    if before is None:
        return [*messages, {"role": "user", "content": text}]
    # The first step has read the attached files, so the later ones get its result instead.
    return [*map(_without_files, messages), {"role": "assistant", "content": before},
            {"role": "user", "content": "The message above is the result of the step before. " + text}]


def _without_files(message: Message) -> Message:
    content = message["content"]
    if isinstance(content, str):
        return message
    return {**message, "content": [part for part in content if part["type"] == "text"]}


async def execute_plan(plan: ExecutionPlan, messages: List[Message], ask: Ask,
                       ask_reviewer: Optional[Ask] = None) -> Dict[str, Any]:
    result: Dict[str, Any] = {"status": "success", "cascaded": False, "multi_stage": False, "stages": []}

    if plan.plan_type == "multi_stage":
        answer: Optional[str] = None
        total = len(plan.stage_routes)
        for number, stage in enumerate(plan.stage_routes, 1):
            model, answer = await _first_available(
                [stage.selected_model, *stage.fallback_models],
                _stage_messages(messages, stage.stage_name, number, total, answer), ask)
            result["stages"].append({"stage": stage.stage_name, "model": model, "output": answer})
        result.update(multi_stage=True, model_used=model, response=answer)

    elif plan.plan_type == "cascade":
        model, answer = await _first_available([plan.selected_model, *plan.fallback_models], messages, ask)
        if model == plan.selected_model and not local_check(plan.verification_strategy, answer):
            if not plan.fallback_models:
                raise NoAnswer(f"{model}: the answer failed its check, and the plan has no backup model")
            model, answer = await _first_available(plan.fallback_models, messages, ask)
            result["cascaded"] = True
        result.update(model_used=model, response=answer)

    else:
        model, answer = await _first_available([plan.selected_model, *plan.fallback_models], messages, ask)
        result.update(model_used=model, response=answer)

    planned = plan.stage_routes[-1].selected_model if result["multi_stage"] else plan.selected_model
    result["used_backup"] = result["model_used"] != planned and not result["cascaded"]
    result["reviews"] = [await _review(v, plan, messages, result["response"], ask_reviewer or ask)
                         for v in plan.verifier_models]
    return result


async def _review(model: str, plan: ExecutionPlan, messages: List[Message], answer: str, ask: Ask) -> Dict[str, Any]:
    """Ask a verifier model about the answer. `passed` is None if there is no clear verdict."""
    checks = ", ".join(c.replace("_", " ") for c in plan.explanation.get("verifier_types", [])) or "correctness"
    question = {"role": "user", "content": (
        f"Another model gave the answer above. Review it for: {checks}. "
        'Reply only with JSON: {"passed": true or false, "problems": "what is wrong, or an empty string"}. '
        "Answer false if anything important is wrong, unsupported or missing.")}
    try:
        reply = await ask(model, [*messages, {"role": "assistant", "content": answer}, question])
    except ModelUnavailable as exc:
        return {"model": model, "passed": None, "problems": f"The review could not be made: {exc}"}
    try:
        verdict = SchemaVerifier().parse(reply)
        passed = verdict.get("passed") if isinstance(verdict, dict) else None
        if isinstance(passed, bool):
            return {"model": model, "passed": passed, "problems": str(verdict.get("problems") or "")}
    except ValueError:
        pass
    return {"model": model, "passed": None, "problems": "The review gave no clear verdict: " + reply.strip()[:300]}
