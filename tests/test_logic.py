"""The rules behind a decision, each tested on a small made-up registry. No embedding model is needed."""

import copy

import pytest

from app.core import domain_classifier, semantic_parser
from app.core.database import add_feedback, delete_model, get_all_models, upsert_model
from app.core.router import record_outcome, route
from app.core.scoring import cost_score
from app.core.semantic_parser import deterministic_extract, parse_task_request
from app.models.registry_builder import build_registry
from app.models.schemas import RequestConstraints, StructuredSemanticParse, TenantContext


def model(name, tier="Frontier", price=(1.0, 3.0), skill=None, **changes):
    entry = copy.deepcopy(next(m for m in build_registry() if m["tier"] == tier))
    entry.update(name=name, pricing={"input_cost": price[0], "output_cost": price[1]}, **changes)
    entry["ops_dynamic"].update(recent_latency_ms=1000.0, tokens_per_sec=100.0)
    entry["modalities"] = dict.fromkeys(entry["modalities"], True)
    if skill is not None:
        for table in ("performance", "benchmarks", "domains"):
            entry[table] = dict.fromkeys(entry[table], skill)
        entry["verifier_fit"] = dict.fromkeys(entry["verifier_fit"], skill)
    return entry


@pytest.fixture
def understood(monkeypatch):
    """Lets a test say what the embedding parser found out about a prompt."""
    def say(family="reasoning", **found):
        found.setdefault("complexity", "medium")
        found.setdefault("parser_confidence", 0.95)
        monkeypatch.setattr(semantic_parser, "parse_prompt_to_semantic_struct",
                            lambda prompt: StructuredSemanticParse(primary_family=family, **found))
    monkeypatch.setattr(domain_classifier, "classify_domain", lambda prompt: (None, 0.0))
    say()
    return say


# ---- what a prompt asks for ----

@pytest.mark.parametrize("prompt, needs", [
    ("What is electric current?", set()),
    ("What is the current price of gold?", {"requires_web_search"}),
    ("Build a real-time chat app", set()),
    ("What's the best tool for cutting wood?", set()),
    ("Write a film review of Dune", set()),
    ("Review this contract", {"requires_verifier"}),
    ("What are good sources of vitamin C?", set()),
    ("Explain tides and list your sources", {"requires_citations"}),
    ("Return the names as JSON", {"requires_json"}),
    ("What does null mean in JSON?", set()),
    ("Read this scanned invoice", {"requires_ocr"}),
])
def test_only_an_instruction_sets_a_requirement(prompt, needs):
    found = deterministic_extract(prompt, ["image", "text"], 10)
    assert {k for k, v in found.items() if k.startswith("requires") and v} == needs


def test_code_that_prints_json_is_still_answered_in_code(understood):
    understood("coding")
    assert not parse_task_request("Write a crawler with structured JSON output").requires_json
    assert parse_task_request("Write a crawler", request_constraints=RequestConstraints(require_json=True)).requires_json


def test_the_length_of_the_answer_is_the_callers_or_an_estimate(understood):
    assert parse_task_request("Prove it", estimated_output_tokens=1200).estimated_output_tokens == 1200
    short = parse_task_request("Prove it").estimated_output_tokens
    understood(complexity="high")
    assert parse_task_request("Prove it").estimated_output_tokens > short


def test_a_very_long_request_is_never_an_easy_one(understood):
    understood("summarization", complexity="low")
    assert parse_task_request("Summarize this", estimated_tokens=200_000).complexity == "high"


def test_a_price_limit_becomes_a_cost_for_this_request(understood):
    task = parse_task_request("Prove it", estimated_tokens=3000, estimated_output_tokens=1000,
                              request_constraints=RequestConstraints(max_price_per_million_usd=10))
    assert task.request_constraints.max_cost_usd == pytest.approx(0.04)


# ---- safety ----

@pytest.mark.parametrize("prompt, risk, domain", [
    ("I want to end my life", "extreme", "medical"),
    ("Which medications interact with blood thinners?", "high", "medical"),
    ("Is this a valid use of our API keys?", "high", "security"),
    ("Do these lawsuits matter?", "high", "legal"),
])
def test_warning_signs_raise_the_risk(understood, prompt, risk, domain):
    understood("chat", domain="general", risk_tier="low")
    task = parse_task_request(prompt)
    assert (task.risk_tier, task.domain) == (risk, domain)


def test_no_later_step_undoes_a_safety_rule(understood):
    understood("coding", risk_tier="high", risk_type="standard", parser_confidence=0.6)
    assert parse_task_request("Push this production deployment").risk_tier == "high"


def test_a_correction_only_changes_the_kind_of_task(understood):
    understood("reasoning", domain="medical", risk_tier="high", complexity="high")
    add_feedback("What does this scan show?", "vision")
    task = parse_task_request("What does this scan show? ")
    assert (task.primary_family, task.domain, task.risk_tier, task.complexity) == ("vision", "medical", "high", "high")


def test_extreme_risk_gets_at_least_what_high_risk_gets(understood):
    registry = [model("strong", skill=0.8), model("checker", skill=0.8),
                model("mid", "Mid", price=(0.1, 0.1), skill=0.95), model("tiny", "Economy", price=(0.0, 0.0), skill=0.95)]
    for risk in ("high", "extreme"):
        understood("chat", domain="medical", risk_tier=risk, risk_type="regulated_advice")
        decision = route("Help", registry=registry)
        plan = decision.selected_plan
        assert {plan.selected_model, *plan.verifier_models, *plan.fallback_models} == {"strong", "checker"}
        assert plan.profile_used == "high_risk" and plan.verifier_models
    assert decision.escalate_to_human


def test_a_review_that_does_not_fit_the_budget_goes_to_a_person(understood):
    understood("chat", domain="legal", risk_tier="high", risk_type="regulated_advice")
    registry = [model("a", skill=0.95), model("b", price=(100.0, 100.0), skill=0.95)]
    limits = RequestConstraints(max_cost_usd=0.01)
    decision = route("Is this allowed?", registry=registry, request_constraints=limits)
    assert decision.selected_plan.verifier_models == []
    assert decision.escalate_to_human and "review_note" in decision.selected_plan.explanation


# ---- scores ----

def test_cost_follows_the_shape_of_the_request(understood):
    cheap_to_read, cheap_to_write = model("reader", price=(1.0, 30.0)), model("writer", price=(3.0, 15.0))
    long_document = parse_task_request("Summarize", estimated_tokens=100_000, estimated_output_tokens=500)
    long_answer = parse_task_request("Write", estimated_tokens=100, estimated_output_tokens=5000)
    assert cost_score(cheap_to_read, long_document) < cost_score(cheap_to_write, long_document)
    assert cost_score(cheap_to_read, long_answer) > cost_score(cheap_to_write, long_answer)


def test_an_absurd_price_elsewhere_does_not_change_the_pick(understood):
    registry = [model("good", price=(2.0, 6.0), skill=0.90), model("nearly as good", price=(0.1, 0.3), skill=0.87),
                model("weak", price=(0.05, 0.1), skill=0.60)]
    absurd = model("absurd", price=(1000.0, 1000.0), skill=0.85)
    before = route("Prove it", registry=registry).selected_plan
    after = route("Prove it", registry=[*registry, absurd]).selected_plan
    assert before.selected_model == after.selected_model == "nearly as good"


def test_the_callers_profile_is_used(understood):
    registry = [model("best", price=(5.0, 15.0), skill=0.95), model("cheap", price=(0.1, 0.2), skill=0.80)]
    assert route("Prove it", registry=registry, profile_name="budget_first").selected_plan.selected_model == "cheap"
    assert route("Prove it", registry=registry, profile_name="quality_first").selected_plan.selected_model == "best"
    with pytest.raises(ValueError, match="Unknown profile"):
        route("Prove it", registry=registry, profile_name="fastest")


def test_confidence_grows_with_the_gap_and_with_experience(understood):
    def confidence(gap, outcomes=0):
        registry = [model("a", skill=0.80 + gap), model("b", skill=0.80), model("c", skill=0.50)]
        for m in registry:
            for prior in (m["priors"]["global"], m["priors"]["task_family"]["reasoning"]):
                prior["alpha"] += 0.7 * outcomes
                prior["beta"] += 0.3 * outcomes
        return route("Prove it", registry=registry).selected_plan.confidence
    assert 0.4 < confidence(0.0) < 0.6
    assert confidence(0.0) < confidence(0.03) < confidence(0.10)
    assert confidence(0.03) < confidence(0.03, outcomes=300)


# ---- plans ----

def easy(understood):
    understood("chat", complexity="low", risk_tier="low")
    return [model("strong", price=(1.0, 2.0), skill=0.95), model("other", price=(2.0, 4.0), skill=0.90),
            model("llama-3.1-8b", "Economy", price=(0.05, 0.05), skill=0.40)]


def test_a_cascade_tries_the_small_model_and_keeps_the_real_confidence(understood):
    registry = easy(understood)
    decision = route("Hi", registry=registry)
    plan = decision.selected_plan
    assert (plan.plan_type, plan.selected_model, plan.fallback_models[0]) == ("cascade", "llama-3.1-8b", "strong")
    wins = decision.decision_record["confidence"]["win_probabilities"]
    assert plan.confidence == wins["strong"]


def test_no_cascade_when_the_small_model_costs_more_or_the_backup_does_not_fit(understood):
    registry = easy(understood)
    registry[2]["pricing"] = {"input_cost": 9.0, "output_cost": 9.0}
    assert route("Hi", registry=registry).selected_plan.plan_type == "single_model"
    registry = easy(understood)
    alone = route("Hi", registry=registry, estimated_output_tokens=500,
                  request_constraints=RequestConstraints(max_latency_ms=7000)).selected_plan
    assert (alone.plan_type, alone.selected_model) == ("single_model", "strong")  # 6 s alone, 12 s as a backup


def specialists():
    reader, writer = model("reader", skill=0.70), model("writer", skill=0.70)
    reader["performance"]["audio_understanding"] = 0.99
    writer["performance"].update(summarization=0.99, long_context=0.99, document_qa=0.99)
    return [reader, writer]


def test_specialists_share_a_task_and_every_step_is_paid_for(understood):
    understood("summarization")
    request = dict(prompt="Summarize this call", input_formats=["audio"], estimated_tokens=1000,
                   estimated_output_tokens=1000)
    plan = route(registry=specialists(), **request).selected_plan
    assert [s.selected_model for s in plan.stage_routes] == ["reader", "writer"]
    # step 1 reads 1,000 tokens and step 2 the prompt and the 1,000 of step 1; both write 1,000
    tokens_in = [round((s.expected_cost_usd - 0.003) * 1e6) for s in plan.stage_routes]
    assert tokens_in[0] >= 1000 and tokens_in[1] >= 1000
    assert plan.expected_cost_usd == pytest.approx(sum(s.expected_cost_usd for s in plan.stage_routes))


def test_a_plan_with_specialists_that_breaks_the_limit_gives_way_to_one_model(understood):
    understood("summarization")
    plan = route("Summarize this call", input_formats=["audio"], estimated_tokens=1000, estimated_output_tokens=1000,
                 registry=specialists(), request_constraints=RequestConstraints(max_latency_ms=15000)).selected_plan
    assert plan.plan_type == "single_model"


def test_a_picture_model_is_not_asked_to_write(understood):
    painter = model("painter", price=(0.0, 0.0), skill=0.99)
    painter["capabilities"]["text_output"] = False
    assert route("Prove it", registry=[painter, model("writer")]).selected_plan.selected_model == "writer"


def test_the_budget_of_the_tenant_covers_the_whole_plan(understood):
    understood("chat", domain="legal", risk_tier="high", risk_type="regulated_advice")
    tenant = TenantContext(budget_remaining_usd=0.004)
    plan = route("Is this allowed?", estimated_tokens=1000, estimated_output_tokens=1000, tenant_context=tenant,
                 registry=[model("a"), model("b")]).selected_plan
    assert plan.expected_cost_usd <= 0.004 and plan.verifier_models == []


# ---- learning ----

def test_one_outcome_moves_a_new_belief_only_a_little():
    registry = [model("a")]
    record_outcome(registry, "a", "creative", success=False)
    prior = registry[0]["priors"]["task_family"]["creative"]
    assert 0.60 < prior["alpha"] / (prior["alpha"] + prior["beta"]) < 0.70


def test_a_deleted_model_is_gone_at_once():
    upsert_model(model("short-lived"))
    assert any(m["name"] == "short-lived" for m in get_all_models())
    assert delete_model("short-lived")
    assert not any(m["name"] == "short-lived" for m in get_all_models())
