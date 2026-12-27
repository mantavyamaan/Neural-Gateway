# Neural Gateway — How It Works

## 1. What Is This Project?

Neural Gateway is a smart "traffic controller" for AI language models.

Imagine you have access to many different AI models, such as GPT, Claude, Gemini and Llama models. Each one has different strengths:

- Some are very capable but expensive.
- Some are cheaper but less capable.
- Some are quick, and some are slow.

Normally, you would have to decide which model to use for every question. Neural Gateway takes over that choice. You use it in two steps.

**Step one, "⚡ Route Request".** You type your prompt and press the button. Neural Gateway:

1. Works out what kind of task your prompt is.
2. Compares the available models on quality, cost, speed and reliability.
3. Picks the model with the best overall score.
4. Runs a statistical simulation to see how sure it can be about that pick.
5. Shows you the pick, along with details about why that model was chosen.

**Step two, "🚀 Generate with Selected Model".** Neural Gateway sends your prompt to the model it just picked, through OpenRouter, with your own OpenRouter key, and shows you the answer. If the plan names more than one model, it runs all of them in order.

In short: Neural Gateway = a router that tries to pick the best AI model for your specific question, and tells you how sure it is.

---

## 2. The Big Picture — How the System Thinks

The core idea behind Neural Gateway can be summarised in one sentence:

> "Don't guess which model is best — compare, simulate, and then decide."

The system balances several competing goals. The main ones are:

| Goal | Meaning | Example |
|---|---|---|
| **Quality** | How good the model is expected to be at this kind of task | 0.86 out of 1.0 |
| **Cost** | How much money the request is expected to cost | $0.0012 per request |
| **Speed** | How quickly the model is expected to respond | 2,100 ms |
| **Reliability** | How rarely the model is expected to fail | 0.99 out of 1.0 |

These goals fight against each other: the best model is usually one of the more expensive ones. Neural Gateway solves this conflict in three moves:

1. **Pareto Frontier** — throw away every model that another model beats: at least as good on every measure, and clearly better on at least one. The models that are left form the shortlist.
2. **Utility score** — combine quality, cost, speed, reliability and three other measures into one number for each model. The model with the highest number is the pick.
3. **Thompson Sampling (Monte-Carlo simulation)** — run 1,500 quick simulated "competitions" between the shortlisted models, adding a bit of random noise each time, because real-world quality is never perfectly predictable. The share of competitions that the pick wins is the **confidence**.

So the utility score chooses the model, and the simulation says how sure the system is about that choice.

The simulation comes from the same family of ideas used in casino "multi-armed bandit" problems: how do you pick the best slot machine when you're not 100% sure which one pays out the most?

---

## 3. System Architecture — The Building Blocks

The backend is built on FastAPI (a modern Python web framework), and the screen you see is built with Streamlit. These are the main parts:

| # | Component | File | Job in One Sentence |
|---|---|---|---|
| 1 | Screen | `frontend.py` | Takes your prompt and settings, and shows the decision and the answer. |
| 2 | Web API | `app/api/routes.py` | Receives each request, and calls the chosen model through OpenRouter. |
| 3 | Router | `app/core/router.py` | Runs the whole decision, step by step. |
| 4 | Model Registry (Database) | `app/core/database.py`, filled by `app/core/openrouter_sync.py` and `app/core/benchmark_sync.py` | Knows every available model and its quality, cost and speed figures. |
| 5 | Prompt Parser | `app/core/embedding_parser.py` and `app/core/semantic_parser.py` | Turns your prompt into numbers and works out what kind of task it is. |
| 6 | Filters | `app/core/feasibility.py` and `app/core/policy.py` | Remove the models that can't do the task or aren't allowed to. |
| 7 | Scoring Engine | `app/core/scoring.py` | Builds the Pareto frontier, scores the models and runs the simulation. |
| 8 | Plan Runner | `app/core/execution.py` | Asks the models in the plan for the answer, and has it checked. |

---

## 4. The Complete Journey of a Request (Step by Step)

This section walks through everything that happens between the moment you press the button and the moment you see the answer.

### Step 1 — You Press "Route Request"

The screen collects:

- The prompt you typed (e.g., "Explain photosynthesis").
- Any files you attached. Each one is uploaded first (`POST /artifacts`), and the request then carries only its ID.
- The settings in the sidebar, such as JSON mode, web search, the longest wait and the highest cost you accept, and which models are allowed.

It then sends an HTTP POST request to the backend. Shortened, it looks like this:

```
POST http://127.0.0.1:8000/route
{
  "prompt": "Explain photosynthesis",
  "estimated_tokens": 5,
  "request_constraints": { "max_latency_ms": 60000, "max_price_per_million_usd": 10 },
  "tenant_context": { "tenant_id": "tenant-ui-demo" }
}
```

The price limit is in dollars per million tokens. The server works out how long the answer is likely to be from the kind of task, and turns the price into a cost limit for this request.

Think of this as dropping a letter into a mailbox: the letter contains your question and your conditions. There is no API key in it, because choosing a model doesn't need one.

### Step 2 — Checking the Request and the Keys

The server first checks that the request has the right shape. A field it doesn't know, or a value of the wrong kind, is refused with a 422 error before any work starts.

Which key is needed depends on what you ask for:

| What you do | Key needed | Without it |
|---|---|---|
| Route a prompt (`/route`) | None | — |
| Get an answer (`/execute`) | Your OpenRouter key, in the `x-openrouter-key` header | 422 error, and nothing else runs |
| Add or delete a model, or report an outcome (`POST /models`, `DELETE /models/{name}`, `/outcome`) | The admin key, in the `x-neural-gateway-admin-key` header | 503 if the server has no admin key set, 401 if the key is wrong |

Your OpenRouter key is used for the call to OpenRouter and is not saved in the database or in a file.

### Step 3 — Loading the Model Registry (Database)

The registry is a small SQLite database that knows which models exist. It is filled when the server starts:

1. `init_db()` creates the tables if they don't exist yet.
2. The current list of models and prices is fetched from OpenRouter and saved. If OpenRouter can't be reached, the models saved earlier are used.
3. In the background, extra signals (what each model's public description and tags say it is good at) are added to the scores.

A model that OpenRouter no longer lists is switched off.

Each model entry is a JSON record. Shortened, it looks like this:

```json
{
  "name": "openai/gpt-4o-mini",
  "provider": "Openai",
  "tier": "Mid",
  "context": { "window": 128000 },
  "pricing": { "input_cost": 0.15, "output_cost": 0.6, "relative_cost_score": 0.015 },
  "performance": { "coding": 0.57, "reasoning": 0.72, "summarization": 0.72 },
  "ops_static": { "latency_score": 0.7, "reliability": 0.99 },
  "ops_dynamic": { "recent_latency_ms": 1200.0, "tokens_per_sec": 110.0 },
  "priors": { "global": { "alpha": 14.0, "beta": 6.0 } },
  "evidence": { "eligible_for_auto_route": true }
}
```

| Field | Simple Meaning |
|---|---|
| `name` | The model's OpenRouter name. |
| `tier` | A rough class: Frontier, Mid or Economy. |
| `context` | How much text the model can read at once, in tokens. |
| `pricing` | Price in dollars per million tokens, and a cost score from 0 to 1. |
| `performance` | Scores from 0 to 1 for each kind of task. |
| `ops_static`, `ops_dynamic` | Speed, reliability and load figures. |
| `priors` | What the system believes about the model's quality so far. Reported outcomes update it. |
| `evidence` | Whether anything is known about the model's skills (a benchmark, or what its public page says), so that it may be picked automatically. |

**Where the numbers come from:** the prices, the context sizes, and what a model can take in and do (pictures, sound, JSON, tools) come from OpenRouter. The quality scores come from three places:

1. **Benchmarks**, where OpenRouter lists them (the Artificial Analysis indexes). These indexes run to 100, but the best models only reach about 60. So they are put on a new scale: the best model gets 0.97, and the others get their share of the way up from 0.50. Without this step, a model with a real benchmark would look worse than one with none.
2. **The tier**, for a model without a benchmark: it starts from the average of the measured models in its tier.
3. **Its public page**: a word or a tag like "coding" adds 0.05 to that skill. It never replaces a benchmark, because it says what a model is meant for and not how good it is.

The speed, failure and load figures are typical figures for the tier, unless OpenRouter lists a measured speed. Reported outcomes (`/outcome`) update `priors`, so the quality estimates follow real results over time.

**Important optimisation:** the model list is kept in memory (`_model_cache` in `app/core/database.py`) and reused for up to 60 seconds, so most requests do not have to read the database again.

### Step 4 — The Embedding Parser (Understanding the Prompt)

Computers cannot compare meaning directly; they can only compare numbers. So Neural Gateway converts your prompt into an **embedding**: a long list of numbers (a vector) that captures the meaning of the text.

- Similar sentences → similar vectors (close together in "meaning space").
- Different topics → very different vectors.

For example, "How do plants make food?" and "Explain photosynthesis" would produce vectors that are close to each other, even though the words are different.

How it works technically:

- `get_parser()` loads the embedding model `BAAI/bge-large-en-v1.5` through `fastembed`, which runs it in ONNX format on an ordinary CPU. The model is downloaded on the first start and cached on disk.
- The parser is loaded when the server starts and kept as a singleton (one shared copy in memory), so it isn't reloaded for each request.
- The first 2,000 characters of your prompt go in, and a vector of 1,024 numbers comes out.

What the vector is used for:

1. **Three classifiers** (logistic regression, trained on more than 6,000 labelled example prompts) decide the kind of task (coding, summarization, chat and so on), the domain (such as legal, medical or general) and the risk level.
2. **The 8 most similar example prompts** vote on the remaining details, such as how complex the task is and whether the answer should be checked.
3. **A safety net** handles unusual prompts. If nothing in the examples is close to your prompt, it is treated as general chat and marked as needing a check.
4. **Safety rules** look for words that signal danger or a sensitive area, such as self-harm, deleting databases, or legal and medical questions. They can raise the risk level, but never lower it, and they have the last word: nothing that comes later can undo them. A prompt that signals danger to someone gets the highest level, "extreme". It is treated at least as strictly as "high", and always goes to a person as well.

After that, simple checks on the prompt and your settings finish the picture. They look for instructions and not for single words: "the current price of gold" needs a web search, "electric current" doesn't. And an everyday coding or writing task outside medicine, law, finance and security is set to low risk, even if the classifier was more cautious.

Why this matters for routing: the kind of task, the domain and the risk level decide which models are allowed, which quality scores count, and how much weight cost gets against quality.

### Step 5 — Filtering, Quality & the Pareto Frontier

Now the list of models gets shorter, in four moves.

**1. Can the model do it?** A model is removed if it isn't available, lacks something the task needs (such as image input, JSON mode or web search), can't read enough text at once, or would break your cost or time limit. By default, a model that nothing is known about is removed too.

**2. Is the model allowed to do it?** Policy rules come next. Legal and high-risk tasks may only use Frontier models. A request for attack code is refused.

If either check leaves no model, or the request is refused, the router abstains: it returns no pick, and the reason.

**3. How good is the model at this task?** Each remaining model gets a contextual quality score from 0 to 1. It mixes what is known about the model overall, about this kind of task and about this domain, and then adjusts the result for how the model is running (speed, failures and load).

**4. Is another model simply better?** If Model A is better than Model B on quality AND on cost, and no worse on anything else, there is no reason to pick B. Model B is said to be **dominated**.

The **Pareto frontier** is the set of models that are not dominated by anyone: a shortlist where every model is a genuine trade-off.

```python
frontier = pareto_frontier(enriched, eps=0.02)
```

It compares five measures: quality, cost, speed, reliability and how the model is running. Cost and speed are worked out for this request: for a long document with a short answer, the price of reading counts most, and for a long answer, the price and the speed of writing. Differences smaller than the margin (`eps`) are ignored, so that a tiny difference doesn't knock a model out. If fewer than three models are left, the next best on quality are added back, so that there is always something to compare.

A simple analogy: imagine shopping for a laptop. If Laptop X is both faster AND cheaper than Laptop Y, you'd never buy Y. The Pareto frontier is the shortlist of laptops where every option makes sense for someone.

**Optimisation note:** the first version made a full copy (`deepcopy`) of every model's record while scoring, and compared the models pair by pair in Python loops. The current version avoids the full copies and compares all the models at once with NumPy. Section 6 shows how much time this saves.

### Step 6 — Utility Score & Monte-Carlo Simulation

This is the heart of Neural Gateway. Even after the Pareto filter, there are still several good models. Which one to pick?

**First, the utility score.** Each model gets one number that adds up what is good about it and takes away what is bad, with weights that depend on the task. Section 5 shows the formula. The model with the highest utility is the pick.

**Then, the doubt.** A model's quality score (e.g., 0.86) is an estimate. On any single request, the real quality might be a bit higher or a bit lower. Thompson Sampling handles this uncertainty by simulating many possible worlds:

1. **Set a deterministic random seed.** The seed is computed from a hash of the model names, the kind of task, the domain and the prompt. The same prompt with the same model data always gives the same result, so a decision can be repeated and checked.

2. **Run 1,500 simulation rounds.** In each round:
   - **Draw a quality.** For each shortlisted model, draw a random quality from a **Beta distribution** centred on its quality score. The fewer outcomes the system has seen from the model, the wider the spread.
   - **Shake the other measures a little.** Cost, reliability and running condition get a very small random change.
   - **Record the winner.** The model with the highest utility in this round gets one "win."

3. **Count the wins.** After 1,500 rounds, you get the share of wins for each model. For example, with made-up numbers:
   ```
   Model A : 1,065 wins  (71%)
   Model B :   435 wins  (29%)
   ```

A simple analogy: instead of asking "which runner is faster on average?", you simulate 1,500 races where each runner has good days and bad days. If your runner wins most of those races, you can be sure about your choice. If the wins are spread out, it was a close call.

**Optimisation note:** the first version ran the 1,500 rounds one by one in a Python loop. The current version draws and scores all 1,500 rounds in one go with NumPy. Every request still gets all 1,500 rounds.

### Step 7 — Confidence Estimation & Final Model Selection

The simulation returns its results as a dictionary:

```python
confidence_data = estimate_confidence(scored, task, effective_profile)
# win_probabilities, top_model, top_confidence, margin, n_simulations, ...
```

The **confidence** of a decision is the share of rounds that the picked model won. A confidence of 0.71 means "in 71% of simulated scenarios, this model was the best choice."

Why report confidence at all? Because it's honest and useful:

- High confidence (e.g., 0.90) → the choice was obvious; one model was clearly ahead.
- Low confidence (e.g., 0.30) → it was a close call between several good models. With a long shortlist the wins are spread over many models, so this is common.

**What happens when confidence is low:** the router still returns its best pick, and flags it for a person to check (`escalate_to_human` is true). By default this happens below 0.55, or below 0.75 for a high-risk task. The flag is also set when the parser wasn't sure what kind of task it was. Low confidence alone never makes the router abstain.

**A shortcut for easy tasks:** if the task is simple and low-risk, and a small model such as Llama 3.1 8B costs less than the pick, the router tries that model first. The pick and the other best-scoring models are its backups. This is called a **cascade**. The confidence you see is still the one of the pick, because it says how sure the router is about its best model. A cascade is not flagged for low confidence, since the task is easy and a better model stands behind the small one.

**The plan:** the final decision is a plan with the picked model, up to three backup models, up to two models that check the answer, and the expected time and cost. A checking model has to judge at least as well as the model it checks, where there is one, and the cheapest of those is used. For a task with several steps (e.g., read a document, then summarise it), the plan can name a different model for each step, if that makes the steps clearly better and stays within your limits.

If a review that a rule asks for doesn't fit in your cost or time limit, it is left out and the answer is flagged for a person to check. If the answer itself would break a limit, the router abstains.

### Step 8 — Calling the Chosen LLM

When you press "Generate with Selected Model", the screen sends your prompt to `/execute`, together with the ID of the plan you were just shown and your OpenRouter key. The server looks the plan up and carries out exactly that plan, on the same files and with the same settings. It doesn't choose again. A plan is remembered for an hour; after that, or if you have changed the prompt, you are asked to route it again.

How the plan is carried out depends on its type:

| Plan | What happens |
|---|---|
| **One model** | The picked model answers. |
| **Cascade** | The cheap model answers first. For a coding task the server checks that the answer is valid Python, for a JSON task that it is valid JSON, and for anything else only that it isn't empty. If the check fails, the first backup model answers instead. |
| **Several stages** | Each model does its step in order, and gets the result of the step before. For a scanned document, for example, one model reads the scan and the next one answers from the text. |

- Every model is called through OpenRouter, so one key is enough for all of them. Models on your own computer are not supported.
- The whole answer comes back at once. The server waits up to 120 seconds for each model.
- If the task needs a web search, because you switched it on or because the prompt asks for something current, OpenRouter's web search is added to the call.
- If a model can't be reached, is overloaded or returns nothing, the next backup model answers. A wrong key or an empty balance would fail the same way everywhere, so then you get the error at once.
- Text is taken out of files that have any (PDF, Word, Excel, PowerPoint, plain text) and added to the prompt. Scans, pictures and recordings are sent as they are.
- Answers are text. A request for a picture or a video gets no model.
- If the plan names models that check the answer, they review it at the end. A review never changes the answer. If it finds a problem, or gives no clear verdict, the answer is flagged for a person to check.

### Step 9 — Packaging the Response & Showing the Result

`/route` sends back the decision. Shortened, with made-up numbers, it looks like this:

```json
{
  "abstain": false,
  "escalate_to_human": false,
  "selected_plan": {
    "plan_type": "single_model",
    "selected_model": "provider/model-a",
    "fallback_models": ["provider/model-b", "provider/model-c"],
    "verifier_models": [],
    "expected_latency_ms": 2150.4,
    "expected_cost_usd": 0.0012,
    "expected_quality": 0.84,
    "confidence": 0.71
  },
  "decision_record": { "status": "routed", "task_summary": {}, "pipeline_trace": {} },
  "summary_text": "=== Neural Gateway Decision === ..."
}
```

| Field | Meaning |
|---|---|
| `abstain` | True if no model was picked. |
| `escalate_to_human` | True if a person should check the decision. |
| `selected_plan` | The picked model, its backups, and the expected time, cost and quality. |
| `confidence` | How sure Neural Gateway was about this choice (0–1). |
| `decision_record` | The full story: what the parser understood, and how many models were left after each filter. |
| `summary_text` | The same decision as plain text. |

`/execute` sends back the answer:

```json
{
  "status": "success",
  "plan_id": "3f0c...",
  "model_used": "provider/model-a",
  "cascaded": false,
  "used_backup": false,
  "multi_stage": false,
  "stages": [],
  "reviews": [],
  "needs_human_check": false,
  "response": "Photosynthesis is the process by which plants..."
}
```

`cascaded` is true if the cheap model's answer failed its check and a backup model answered. `used_backup` is true if the picked model couldn't answer at all. `stages` holds the result of every step of a plan with several stages, and `reviews` what the checking models said.

The screen shows the picked model, the confidence, the expected time and cost, what the parser understood, and how many models were left after each filter. The full JSON is one click away. The answer appears below it after you generate it.

---

## 5. The Math and Logic in Plain English

### Pareto Dominance (the filter)

Every model is described by five measures: quality, cost, speed, reliability and how it is running. Model A **dominates** Model B if:

- A is at least as good as B on all five, within a small margin, AND
- A is better than B by more than that margin on at least one of them.

The margin is 0.02 on the 0–1 scale, and 0.003 for cost. Every dominated model is removed. What remains is the frontier: the models where improving one measure means giving up some of another.

### The Utility Function (the score)

Each model gets a utility score made of seven parts:

$$U = w_q Q - w_u N - w_c C + w_l L + w_r R + w_s S + w_h H$$

Each part is scaled from 0 to 1 across the shortlist, the models that are left after the Pareto step. So one absurdly expensive model elsewhere in the registry can't make all the others look equally cheap. A gap that is too small to matter (under 0.05, or 0.01 for cost) is not stretched to the full scale:

| Part | Meaning | Weight in the "balanced" profile |
|---|---|---|
| $Q$ | Quality for this task | 0.30 |
| $N$ | How uncertain that quality is (counts against the model) | 0.10 |
| $C$ | Cost of this request, as its average price per token (counts against the model) | 0.30 |
| $L$ | Speed for this request, from the wait for the first word and the time to write the answer | 0.10 |
| $R$ | Reliability | 0.10 |
| $S$ | How suitable the model is for the risk and domain | 0.05 |
| $H$ | How the model is running (delays, failures, load) | 0.05 |

The weights change with the task. High-risk tasks care much less about cost and more about reliability and safety. Simple chat cares most about cost. Coding, research and several other kinds of work have their own profiles, all in `WEIGHT_PROFILES` in `app/core/scoring.py`. A request can also name a profile itself, with `profile_name`. High-risk tasks keep the strict one whatever the request says.

The quality score is a weighted average too: what the system believes about the model overall (13%) and at this kind of task (24%), how its skills fit the task (20%) and its steps (26%), and how it does in the domain (17%). That average counts for 76%, and how the model is running for the other 24%.

### Why Add Random Noise?

Because real model performance varies, and the quality scores are only estimates. The fixed scores alone would say which model is ahead, but not whether it is far ahead or only just. The random draws ask "what if the underdog performs well today?" many times over, and the answer is the confidence.

How far a draw can stray depends on the two beliefs that outcomes update, and only as far as their share in the quality score. The draw is then put on the same 0 to 1 scale as the quality in the formula, so that a surprise counts exactly as much as a real difference would.

### Why a Deterministic Seed?

Pure randomness would mean the same prompt could get a different confidence on different tries, making debugging a nightmare. The random generator is seeded with a hash of the sorted model names, the kind of task, the domain and the prompt. So the "randomness" is repeatable: the same prompt with the same model data gives the same decision and the same confidence. The model data itself can change, for example when the server restarts and fetches the models again, or when outcomes are reported.

---

## 6. Performance Optimisations

The scoring code was rewritten on 16 July 2026. Three things changed:

| Part | Before | After |
|---|---|---|
| Copies of the model records (`scoring.py`) | A full copy (`deepcopy`) of every model's record in the quality step, and another in the utility step | No copy in the quality step, a light copy in the utility step |
| Pareto frontier | Every pair of models compared one by one in Python loops | All pairs compared at once with NumPy |
| Monte-Carlo simulation | 1,500 rounds run one by one, one random draw at a time | All 1,500 rounds drawn and scored in one go with NumPy |

**What that saved, measured on 27 December 2026:**

| What was timed | Before | After | Change |
|---|---|---|---|
| Scoring and picking a model, typical request | 26 ms | 4 ms | about 85% less |
| Scoring and picking a model, all 342 models in the running | 234 ms | 49 ms | about 79% less |
| Pareto frontier alone, 200 models | 34 ms | 6 ms | about 5× faster |

**Same decisions:** the old and new code picked the same model, with the same ranking and the same confidence score, in all 500 test requests.

**How it was measured:** the version from 13 July and the version from 16 July ran on the same machine (2.3 GHz Intel Xeon), with the same 342-model registry, the same scoring weights and the same made-up requests: 500 random ones for the typical case and 120 for the case with all 342 models. The times are medians, and cover the steps from filtering the models to the confidence score. They do not include reading the prompt (Step 4) or waiting for the chosen model's answer (Step 8), so they are not the time of a whole request.

**Since then:** the scoring rules were corrected on 27 December 2026 (see Section 5), so today's picks differ from both of those versions. The work per request is about the same: with a list of 338 models, the corrected version took 18 ms and the one before it 19 ms on the same machine.

**Also kept in memory:**

- The embedding model is loaded once and reused for every request.
- The analysis of a prompt is remembered, so the same prompt is not analysed twice (up to 1,000 prompts).
- The model list is reused for up to 60 seconds before it is read from the database again.

---

## 7. Configuration — Every Setting Explained

These settings go in a `.env` file or in the environment. All of them are optional.

| Setting | Default | What It Does |
|---|---|---|
| `NEURAL_GATEWAY_ALLOWED_PROVIDERS` | not set | Only route to these providers, e.g. `OpenAI,Anthropic`. A single request can set its own list. |
| `NEURAL_GATEWAY_ESCALATE_THRESHOLD` | 0.55 | Below this confidence, the pick is flagged for a person to check. |
| `NEURAL_GATEWAY_HIGH_THRESHOLD` | 0.75 | The same, for high-risk tasks. |
| `NEURAL_GATEWAY_PARSER_ESCALATE_THRESHOLD` | 0.65 | Flag the pick when the parser is less sure than this about the kind of task. |
| `NEURAL_GATEWAY_REQUIRE_MEASURED_EVIDENCE` | true | Only pick models that something is known about: a benchmark, or what their public page says. |
| `NEURAL_GATEWAY_ADMIN_API_KEY` | not set | The key for adding and deleting models and reporting outcomes. Without it, those actions are switched off. |
| `NEURAL_GATEWAY_ALLOW_SERVER_FILE_PATHS` | false | Whether a request may name files on the server for the router to inspect. |
| `NEURAL_GATEWAY_CORS_ORIGINS` | `http://localhost:8501,http://127.0.0.1:8501` | Which web pages may call the API from a browser. |
| `NEURAL_GATEWAY_EMBEDDING_MODEL` | `BAAI/bge-small-en-v1.5` | The small embedding model that recognises business domains (CRM, HR, projects and accounts). The main parser's model is set in `embedding_parser.py`. |
| `NEURAL_GATEWAY_DB_PATH` | `neural_gateway_registry.db` | Where the registry database is kept. |
| `NEURAL_GATEWAY_UPLOAD_DIR` | `data/uploads` | Where uploaded files are kept. They are deleted after a day. |
| `NEURAL_GATEWAY_API_URL` | `http://127.0.0.1:8000` | Where the screen (`frontend.py`) finds the backend. |

Two values are set in the code rather than in `.env`: the 1,500 simulation rounds (`n_sim` in `app/core/scoring.py`) and the 60 seconds the model list is kept in memory (`_MODEL_CACHE_TTL` in `app/core/database.py`).

New OpenRouter models are added by themselves each time the server starts. To add or change one by hand, send its record to `POST /models` with the admin key. It can be used from the next request on, with no restart. Unless `NEURAL_GATEWAY_REQUIRE_MEASURED_EVIDENCE` is false, the record must also mark the model as ready to pick (`"evidence": {"eligible_for_auto_route": true}`).

---

## 8. Every Technical Term in Simple Words

| Term | Simple Meaning |
|---|---|
| LLM | Large Language Model — an AI that reads and writes text (GPT, Claude, Llama). |
| FastAPI | A Python framework for building fast web servers/APIs. |
| Endpoint | A web address the server listens on, like `/route`. |
| API Key | A secret password that proves you're allowed to use a paid AI service. |
| OpenRouter | A service that gives access to models from many companies with one key. |
| Registry | The database of models that the router can choose from. |
| Embedding | A list of numbers that represents the meaning of a piece of text. |
| ONNX | A portable file format for neural networks that runs fast on normal CPUs. |
| Logistic Regression | A simple, fast method that learns from labelled examples to sort things into groups. |
| Pareto Frontier | The shortlist of options where nothing else is better on all counts. |
| Dominated | An option that another option beats: at least as good on everything, and clearly better on something. Safe to discard. |
| Monte-Carlo Simulation | Answering "what's likely to happen?" by running many quick randomised trials. |
| Thompson Sampling | Drawing random values from what you believe about each option, to see how often each one comes out best. |
| Beta Distribution | A way to describe a belief about a number between 0 and 1, including how unsure you are. |
| Utility | A single combined score: what is good about a model minus what is bad about it. |
| Confidence Score | The percentage of simulations that the chosen model won. |
| Abstain | Return no model, because none is suitable or the request isn't allowed. |
| Escalate | Flag the decision for a person to check. |
| Cascade | Try a cheap model first, and use a backup model if the answer fails a check. |
| Latency | How long a request takes, usually measured in milliseconds. |
| Singleton / Cache | Keeping one shared copy of something expensive in memory instead of rebuilding it repeatedly. |
| Deterministic Seed | A fixed starting point for the random generator, so "random" results are repeatable. |
| Throughput | How much work per second — here, tokens generated per second. |

---

## 9. Frequently Asked Questions

| Question | Answer |
|---|---|
| Do I need an API key for every model? | No. One OpenRouter key covers all of them, and you only need it to generate an answer. Routing needs no key. Your key goes to OpenRouter and is not saved. |
| Can I turn the simulation off? | No, there is no setting for it. It adds very little time (see Section 6). |
| How do I add a new model? | New OpenRouter models arrive by themselves when the server starts. To add one by hand, send it to `POST /models` with the admin key. |
| Is routing deterministic? | Yes, as long as the model data stays the same. The random seed comes from the prompt, the kind of task, the domain and the model names. |
| Why did my request get a 401 error? | The admin key was wrong. Adding or deleting models and reporting outcomes need it. |
| Why did `/execute` answer with a 422 error? | The OpenRouter key is missing from the request, or a field has the wrong shape. |
| Why was no model picked? | No model met all your limits, or the request isn't allowed. The reason is in `decision_record`. Raising the cost or time limit often helps. |
| What hardware do I need? | An ordinary computer. The embedding models run on the CPU, so no GPU is needed. |
| Does Neural Gateway make the AI smarter? | No — it doesn't change any model. It tries to send your prompt to the most suitable one. |
| What happens if two models are nearly tied? | The one with the higher utility score is still picked, but the confidence will be low (near 0.5 or less), and below 0.55 the pick is flagged for a person to check. |
