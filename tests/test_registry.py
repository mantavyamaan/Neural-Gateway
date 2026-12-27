"""How OpenRouter's list becomes the model registry, on a small made-up list."""

import json

import pytest

from app.core import benchmark_sync, openrouter_sync
from app.core.database import bulk_upsert_models, delete_model, get_model
from app.models.registry_builder import _classify_tier, build_registry


def listed(name, intelligence=None, coding=None, description="", inputs=("text",), outputs=("text",),
           parameters=("tools", "response_format"), price="0.000001", context=128_000):
    bench = {"intelligence_index": intelligence, "coding_index": coding}
    return {"id": f"maker/{name}", "name": name, "description": description, "context_length": context,
            "pricing": {"prompt": price, "completion": price}, "hugging_face_id": "",
            "architecture": {"input_modalities": list(inputs), "output_modalities": list(outputs)},
            "supported_parameters": list(parameters),
            "benchmarks": {"artificial_analysis": {k: v for k, v in bench.items() if v is not None}}}


@pytest.fixture
def sync(monkeypatch):
    names = set()

    def run(models):
        names.update(m["id"] for m in models)
        monkeypatch.setattr(openrouter_sync, "fetch_openrouter_models", lambda: models)
        monkeypatch.setattr(benchmark_sync, "_safe_get", lambda url, timeout=15:
                            json.dumps({"data": models}).encode() if "openrouter" in url else None)
        openrouter_sync.sync_openrouter_models()
        benchmark_sync.run_benchmark_sync()
        return {m["name"]: get_model(m["id"]) for m in models}
    yield run
    for name in names:
        delete_model(name)


@pytest.mark.parametrize("name, tier", [
    ("gemini-2.5-pro", "Frontier"), ("gpt-5", "Frontier"), ("gpt-5.4-mini", "Frontier"), ("gpt-5.4-nano", "Economy"),
    ("minimax-m3", "Mid"), ("gemma-3-27b-it", "Mid"), ("cogito-v2.1-671b", "Mid"), ("qwen3-30b-a3b", "Mid"),
    ("llama-3.1-8b-instruct", "Economy"), ("command-r7b-12-2024", "Economy"), ("inflection-3-productivity", "Mid"),
    ("gpt-4o-mini", "Mid"), ("mistral-small-2603", "Economy"), ("deepseek-r1-distill-llama-70b", "Economy"),
])
def test_a_tier_comes_from_whole_words_and_sizes(name, tier):
    assert _classify_tier(name) == tier


def test_a_measured_model_is_not_ranked_below_an_unmeasured_one(sync):
    # The best models only reach about 60 on this index, which runs to 100.
    models = [listed(f"m{i}-pro", intelligence=value) for i, value in enumerate((60, 50, 40, 35, 30))]
    found = sync([*models, listed("unknown-pro", description="a coding model")])
    reasoning = {name: m["performance"]["reasoning"] for name, m in found.items()}
    assert reasoning["m0-pro"] == 0.97
    assert reasoning["m0-pro"] > reasoning["m1-pro"] > reasoning["unknown-pro"] > reasoning["m4-pro"]


def test_a_word_in_the_description_never_replaces_a_benchmark(sync):
    found = sync([listed("top", intelligence=60, coding=70), listed("measured", intelligence=30, coding=20,
                  description="Our best coding model"), listed("plain"), listed("described", description="Made for coding"),
                  listed("chatty", description="Gives an answer to every question")])
    coding = {name: m["performance"]["coding"] for name, m in found.items()}
    assert coding["measured"] < 0.70
    assert coding["described"] == pytest.approx(coding["plain"] + benchmark_sync.SIGNAL_BONUS)
    assert coding["chatty"] == coding["plain"]  # "answer" holds the letters "swe"


def test_running_the_sync_again_changes_nothing(sync):
    models = [listed("a", description="coding"), listed("b", context=8000)]
    first = sync(models)["a"]["performance"]
    benchmark_sync.run_benchmark_sync()
    assert get_model("maker/a")["performance"] == first


def test_only_models_with_evidence_about_their_skills_are_unlocked(sync):
    found = sync([listed("measured", intelligence=40), listed("described", description="multilingual"), listed("silent")])
    assert {n: m["evidence"]["eligible_for_auto_route"] for n, m in found.items()} == {
        "measured": True, "described": True, "silent": False}


def test_what_a_model_can_do_comes_from_openrouter(sync):
    found = sync([listed("sees", inputs=("text", "image")), listed("gemini-pro", parameters=("temperature",)),
                  listed("paints", outputs=("image",))])
    assert found["sees"]["modalities"]["image"] and found["sees"]["capabilities"]["ocr"]
    blind = found["gemini-pro"]
    assert not (blind["modalities"]["image"] or blind["modalities"]["audio"] or blind["capabilities"]["ocr"])
    assert not (blind["capabilities"]["json_mode"] or blind["capabilities"]["function_calling"])
    assert not found["paints"]["capabilities"]["text_output"]


def test_a_price_that_varies_is_not_a_bargain(sync):
    sync([listed("fixed"), listed("varies", price="-1")])
    assert get_model("maker/varies") is None


def test_a_model_that_is_no_longer_offered_is_not_picked(sync):
    by_hand = {**build_registry()[0], "name": "added-by-hand"}
    bulk_upsert_models([by_hand])
    try:
        sync([listed("stays"), listed("goes")])
        sync([listed("stays")])
        assert get_model("maker/goes")["status"] == "inactive"
        assert get_model("maker/stays")["status"] == get_model("added-by-hand")["status"] == "active"
    finally:
        delete_model("added-by-hand")


def test_what_was_learned_survives_a_restart(sync):
    learned = sync([listed("a", description="coding")])["a"]
    learned["priors"]["global"]["alpha"] = 99.0
    bulk_upsert_models([learned])
    assert sync([listed("a", description="coding")])["a"]["priors"]["global"]["alpha"] == 99.0


def test_the_development_registry_is_the_same_every_time():
    assert build_registry() == build_registry()
