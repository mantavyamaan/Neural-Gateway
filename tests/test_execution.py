"""Carrying out a plan: which models are asked, in what order, and with what."""

import asyncio

import pytest

from app.core.execution import ModelUnavailable, NoAnswer, execute_plan
from app.core.verifiers import ExecutionVerifier, SchemaVerifier
from app.models.schemas import ExecutionPlan, StageRoute


def make_plan(plan_type="single_model", model="main", fallbacks=("backup",), verifiers=(), stages=(), strategy=None):
    return ExecutionPlan(
        plan_id="p1", plan_type=plan_type, selected_model=model,
        stage_routes=[StageRoute(i, name, m, ["spare"], [], 0.9, 1.0, 0.0, "") for i, (name, m) in enumerate(stages, 1)],
        fallback_models=list(fallbacks), verifier_models=list(verifiers), expected_latency_ms=1.0, expected_cost_usd=0.0,
        expected_quality=0.8, confidence=0.8, utility=0.1, confidence_margin=0.1, profile_used="balanced",
        explanation={"verifier_types": ["factuality_review"]}, trace={}, verification_strategy=strategy)


def run(plan, answers, messages=None):
    """`answers` maps a model to its answer, or to an exception."""
    calls = []

    async def ask(model, chat):
        calls.append((model, chat))
        answer = answers[model]
        if isinstance(answer, Exception):
            raise answer
        return answer
    result = asyncio.run(execute_plan(plan, messages or [{"role": "user", "content": "Do it"}], ask))
    return result, calls


def test_single_model_plan_asks_only_the_chosen_model():
    result, calls = run(make_plan(), {"main": "hello"})
    assert [m for m, _ in calls] == ["main"]
    assert result["model_used"] == "main" and result["response"] == "hello"
    assert not result["used_backup"]


def test_backup_answers_when_the_provider_fails():
    result, _ = run(make_plan(), {"main": ModelUnavailable("503"), "backup": "hello"})
    assert result["model_used"] == "backup" and result["used_backup"]


def test_no_answer_names_every_model_that_failed():
    with pytest.raises(NoAnswer, match="main: 503; backup: 429"):
        run(make_plan(), {"main": ModelUnavailable("503"), "backup": ModelUnavailable("429")})


def test_cascade_keeps_a_right_answer_that_comes_with_an_explanation():
    answer = "Here you go:\n```python\ndef add(a, b):\n    return a + b\n```\nIt adds two numbers."
    result, calls = run(make_plan("cascade", strategy="ast_execution"), {"main": answer})
    assert result["model_used"] == "main" and not result["cascaded"] and len(calls) == 1


def test_cascade_escalates_when_the_code_is_broken():
    result, _ = run(make_plan("cascade", strategy="ast_execution"),
                    {"main": "```python\ndef add(a, b:\n    return a\n```", "backup": "```python\nx = 1\n```"})
    assert result["model_used"] == "backup" and result["cascaded"]


def test_stages_run_in_order_and_pass_their_result_on():
    picture = {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}
    messages = [{"role": "user", "content": [{"type": "text", "text": "Total?"}, picture]}]
    plan = make_plan("multi_stage", model=None, fallbacks=(), stages=[("ocr", "reader"), ("document_qa", "thinker")])
    result, calls = run(plan, {"reader": "TOTAL 42", "thinker": "The total is 42."}, messages)
    assert [m for m, _ in calls] == ["reader", "thinker"]
    assert picture in calls[0][1][0]["content"]
    assert picture not in calls[1][1][0]["content"]  # the second stage works from the text
    assert {"role": "assistant", "content": "TOTAL 42"} in calls[1][1]
    assert result["response"] == "The total is 42." and result["model_used"] == "thinker"
    assert [s["output"] for s in result["stages"]] == ["TOTAL 42", "The total is 42."]


@pytest.mark.parametrize("reply,passed", [
    ('{"passed": true, "problems": ""}', True),
    ('Sure:\n```json\n{"passed": false, "problems": "The date is wrong"}\n```', False),
    ("Looks good to me", None),
    (ModelUnavailable("503"), None),
])
def test_reviews_are_reported_and_never_change_the_answer(reply, passed):
    result, calls = run(make_plan(verifiers=["checker"]), {"main": "answer", "checker": reply})
    assert result["response"] == "answer"
    assert result["reviews"][0]["model"] == "checker" and result["reviews"][0]["passed"] is passed
    assert "factuality review" in calls[-1][1][-1]["content"]


@pytest.mark.parametrize("answer,expected", [
    ("x = 1\nprint(x)", True),
    ("```python\nx = (1\n```", False),
    ("```python\nx = 1\n```\nand\n```python\ny = \n```", False),
    ("```python\n>>> 1 + 1\n2\n```", True),
    ("```javascript\nconst x = {a: 1};\n```", None),
    ("```\nnpm install\n```", None),
    ("```\ndef f(:\n    pass\n```", False),
    ("def f(:\n    return 1", False),
    ("len() returns the number of items in a list.", None),
    ("   ", False),
])
def test_python_check_looks_at_the_code_inside_the_answer(answer, expected):
    assert ExecutionVerifier().check(answer) is expected


@pytest.mark.parametrize("answer,ok", [
    ('{"a": 1}', True),
    ('Here it is:\n```json\n[1, 2]\n```\nDone.', True),
    ("```json\n{'a': 1}\n```", False),
    ("42", False),
    ("There is no JSON here", False),
])
def test_json_check(answer, ok):
    assert SchemaVerifier().verify(answer) is ok
