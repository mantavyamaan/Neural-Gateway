"""The HTTP path a screen takes: upload, route, then carry out the plan that was shown."""

import json

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import routes
from app.core import artifact_store, plan_store

KEY = {"x-openrouter-key": "test-key"}


class FakeOpenRouter:
    """Answers like OpenRouter and keeps what it was asked."""

    def __init__(self, status=200, answer="fine"):
        self.asked, self.status, self.answer = [], status, answer

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.asked.append(body)
        if self.status != 200:
            return httpx.Response(self.status, json={"error": {"message": "no"}})
        review = "Review it for" in str(body["messages"][-1]["content"])
        content = '{"passed": true, "problems": ""}' if review else self.answer
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(artifact_store, "UPLOAD_DIR", tmp_path)
    app = FastAPI()
    app.include_router(routes.router)
    return TestClient(app)


@pytest.fixture
def openrouter(monkeypatch):
    fake, real = FakeOpenRouter(), httpx.AsyncClient
    monkeypatch.setattr(routes.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(fake), **kw))
    return fake


def upload(client, name, data):
    response = client.post("/artifacts", params={"name": name}, content=data)
    assert response.status_code == 201, response.text
    return response.json()


def test_execute_runs_the_plan_that_was_shown(client, openrouter):
    names = [m["name"] for m in client.get("/models").json() if m["provider"] == "Anthropic"]
    request = {"prompt": "Write a haiku about the ocean.",
               "tenant_context": {"allowed_models": names},
               "request_constraints": {"max_latency_ms": 60000}}
    plan = client.post("/route", json=request).json()["selected_plan"]
    assert plan["selected_model"] in names
    result = client.post("/execute", json={"prompt": request["prompt"], "plan_id": plan["plan_id"]}, headers=KEY).json()
    assert result["plan_id"] == plan["plan_id"]
    assert openrouter.asked[0]["model"] == plan["selected_model"] == result["model_used"]


def test_execute_refuses_an_unknown_plan_or_a_changed_prompt(client, openrouter):
    plan = client.post("/route", json={"prompt": "Write a haiku about the ocean."}).json()["selected_plan"]
    assert client.post("/execute", json={"prompt": "x", "plan_id": "gone"}, headers=KEY).status_code == 410
    assert client.post("/execute", json={"prompt": "Something else", "plan_id": plan["plan_id"]}, headers=KEY).status_code == 409
    assert openrouter.asked == []


def test_plans_are_forgotten_after_a_while(client, monkeypatch):
    plan = client.post("/route", json={"prompt": "Write a haiku about the ocean."}).json()["selected_plan"]
    assert plan_store.recall(plan["plan_id"]) is not None
    monkeypatch.setattr(plan_store, "KEEP_SECONDS", -1)
    assert plan_store.recall(plan["plan_id"]) is None


def test_an_uploaded_file_is_inspected_and_reaches_the_model(client, openrouter):
    contract = b"THIS AGREEMENT is made between the parties. The obligations and liability of each party are 12345."
    stored = upload(client, "contract.txt", contract)
    assert stored["format"] == "text" and stored["estimated_tokens"] == len(contract) // 4 + 1
    request = {"prompt": "What does this say?", "artifact_ids": [stored["artifact_id"]]}
    routed = client.post("/route", json=request).json()
    assert routed["decision_record"]["task_summary"]["inferred_topics"] == ["legal_contract"]
    client.post("/execute", json={**request, "plan_id": routed["selected_plan"]["plan_id"]}, headers=KEY)
    sent = openrouter.asked[0]["messages"][-1]["content"]
    assert sent.startswith("What does this say?") and "contract.txt" in sent and "12345" in sent


def test_an_uploaded_picture_is_sent_as_a_picture_and_counted_as_one(client, openrouter):
    pillow = pytest.importorskip("PIL.Image")
    import io
    import os
    buffer = io.BytesIO()
    pillow.frombytes("RGB", (400, 300), os.urandom(400 * 300 * 3)).save(buffer, "PNG")  # about 360 kB
    stored = upload(client, "photo.png", buffer.getvalue())
    assert stored["estimated_tokens"] < 2000
    request = {"prompt": "What is in this picture?", "artifact_ids": [stored["artifact_id"]]}
    plan = client.post("/route", json=request).json()["selected_plan"]
    client.post("/execute", json={**request, "plan_id": plan["plan_id"]}, headers=KEY)
    parts = openrouter.asked[0]["messages"][0]["content"]
    assert [p["type"] for p in parts] == ["text", "image_url"]


@pytest.mark.parametrize("artifact_id", ["../../.env", "0" * 32, "", "a" * 31 + "/"])
def test_only_uploaded_files_can_be_named(client, artifact_id):
    response = client.post("/route", json={"prompt": "Read this", "artifact_ids": [artifact_id]})
    assert response.status_code == 422


def test_uploads_are_limited(client, monkeypatch):
    assert client.post("/artifacts", params={"name": "tool.exe"}, content=b"MZ").status_code == 415
    assert client.post("/artifacts", params={"name": "empty.txt"}, content=b"").status_code == 415
    monkeypatch.setattr(artifact_store, "MAX_UPLOAD_BYTES", 10)
    assert client.post("/artifacts", params={"name": "big.txt"}, content=b"x" * 11).status_code == 413


@pytest.mark.parametrize("prompt,formats", [
    ("Summarize this 45-minute engineering meeting recording. Extract action items.", ["audio", "text"]),
    ("Extract text from this scanned invoice and list the totals", ["image", "text"]),
])
def test_plans_with_several_stages_can_be_carried_out(client, openrouter, prompt, formats):
    plan = client.post("/route", json={"prompt": prompt, "input_formats": formats}).json()["selected_plan"]
    # Either one model does everything, or the plan says which model does which stage.
    if plan["plan_type"] == "multi_stage":
        expected = [s["selected_model"] for s in plan["stage_routes"]]
    else:
        assert plan["selected_model"]
        expected = [plan["selected_model"]]
    result = client.post("/execute", json={"prompt": prompt, "plan_id": plan["plan_id"]}, headers=KEY).json()
    assert [q["model"] for q in openrouter.asked] == expected + plan["verifier_models"]
    assert result["response"] == "fine"


def test_json_and_web_search_settings_reach_the_model(client, openrouter):
    openrouter.answer = '{"a": 1}'
    request = {"prompt": "List three colours", "request_constraints": {"require_json": True, "require_web_search": True}}
    client.post("/execute", json=request, headers=KEY)
    assert openrouter.asked[0]["response_format"] == {"type": "json_object"}
    assert openrouter.asked[0]["plugins"] == [{"id": "web"}]
    assert "JSON" in openrouter.asked[0]["messages"][0]["content"]


def test_a_wrong_key_is_not_tried_on_every_model(client, openrouter):
    openrouter.status = 401
    assert client.post("/execute", json={"prompt": "Write a haiku about the ocean."}, headers=KEY).status_code == 502
    assert len(openrouter.asked) == 1


def test_an_overloaded_provider_is_replaced_by_the_backups(client, openrouter):
    openrouter.status = 503
    assert client.post("/execute", json={"prompt": "Write a haiku about the ocean."}, headers=KEY).status_code == 502
    assert len({q["model"] for q in openrouter.asked}) > 1


@pytest.mark.parametrize("labels", [{"primary_family": "vision"}, {"domain": "crm"}, {"domain": "project"}, {"domain": "accounts"}])
def test_corrections_accept_every_label_the_screen_offers(client, monkeypatch, labels):
    added = []
    parser = type("Parser", (), {"add_example": lambda self, example: added.append(example)})()
    monkeypatch.setattr("app.core.embedding_parser.get_parser", lambda: parser)
    body = {"prompt": "x", "primary_family": "chat", "domain": "general", "risk_tier": "low", **labels}
    assert client.post("/train_parser", json=body).status_code == 200
    assert added[0]["text"] == "x" and labels.items() <= added[0].items()


def test_a_prompt_about_something_current_gets_a_web_search(client, openrouter):
    for prompt, searches in (("What is the current price of gold?", True), ("What is electric current?", False)):
        openrouter.asked.clear()
        assert client.post("/execute", json={"prompt": prompt}, headers=KEY).status_code == 200
        assert ("plugins" in openrouter.asked[0]) is searches


def test_an_unknown_profile_is_refused(client):
    answer = client.post("/route", json={"prompt": "Hi", "profile_name": "fastest"})
    assert answer.status_code == 422 and "budget_first" in answer.text
