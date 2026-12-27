# Neural Gateway

> **🌐 [Try the Live Demo →](https://mantavyamaan.github.io/Neural-Gateway/demo)**

It is a complete, end-to-end AI agent and neural routing gateway, exposed as a FastAPI service. Neural Gateway decides *which model or execution plan* should handle a request, taking into account task requirements, governance policy, runtime health, cost, latency, uncertainty, and SLAs. It then carries out that plan through OpenRouter and returns the finished answer.


## How it's organized

```
neural_gateway/
├── app/
│   ├── main.py                 # FastAPI app entrypoint (uvicorn target)
│   ├── config.py                # version stamps, feature flags & thresholds
│   ├── models/
│   │   ├── schemas.py            # internal dataclasses (TaskFeatures, ExecutionPlan, ...)
│   │   ├── catalog.py             # provider -> model name catalog
│   │   └── registry_builder.py     # canonical model registry builder & telemetry defaults
│   ├── core/
│   │   ├── database.py              # SQLite persistence layer with in-memory TTL caching
│   │   ├── openrouter_sync.py       # fetches live models and pricing from OpenRouter API
│   │   ├── benchmark_sync.py        # what public pages say a model is good at (OpenRouter + HuggingFace Hub)
│   │   ├── artifact_inspection.py   # PyMuPDF / Pillow / FFprobe / openpyxl / pptx file inspector
│   │   ├── embedding_parser.py      # ONNX vector embeddings + class-balanced Logistic Regression
│   │   ├── domain_classifier.py     # semantic embedding domain classifier
│   │   ├── semantic_parser.py        # task request parsing & topic-driven domain integration
│   │   ├── feasibility.py             # SLA & hard constraint filtering
│   │   ├── policy.py                   # governance & policy enforcement engine
│   │   ├── scoring.py                   # 7D Bayesian quality, vectorized Pareto & utility scoring
│   │   ├── planning.py                   # single-model & multi-stage execution plan builder
│   │   ├── verifiers.py                  # local zero-cost AST syntax & JSON schema verifiers
│   │   ├── router.py                      # route() — primary end-to-end routing engine
│   │   ├── execution.py                   # carries out a plan: backups, cascade, stages, reviews
│   │   ├── artifact_store.py              # uploaded files, found by a random ID and kept for a day
│   │   ├── plan_store.py                  # remembers routed plans, so /execute runs the plan you saw
│   │   ├── request_content.py             # turns a prompt and its files into the messages a model gets
│   │   └── formatting.py                   # human-readable decision summaries & explanations
│   └── api/
│       ├── schemas.py                       # Pydantic request/response schemas
│       └── routes.py                         # FastAPI endpoints (/route, /execute, /train_parser, ...)
├── data/
│   ├── semantic_examples.json   # 6,000+ labeled prompt training examples
│   ├── domain_examples.json     # domain embedding lookup dataset
│   └── golden_eval.json         # 80-prompt evaluation benchmark suite
├── app/static/                  # the 3D screen that the service shows at /ui/
├── demo/                        # the same screen as a public demo: the routing rules, all in the browser
│   └── index.html
├── scripts/
│   ├── eval_router.py           # automated 3-metric accuracy evaluation runner
│   ├── generate_training_data.py # synthetic dataset generator script
│   └── run_benchmark_sync.py    # standalone benchmark sync command
├── tests/
│   ├── test_router.py           # end-to-end scenario tests
│   ├── test_domain_classifier.py # domain classification unit tests
│   ├── test_execution.py        # backups, cascade, stages and reviews, with made-up models
│   ├── test_api_execute.py      # /artifacts, /route and /execute together, with a stand-in OpenRouter
│   ├── test_logic.py            # every rule behind a decision, on a small made-up registry
│   ├── test_registry.py         # how OpenRouter's list becomes the model registry
│   └── test_hardening.py        # SLA constraint & security hardening tests
├── frontend.py                  # shows the screen inside Streamlit
├── requirements.txt             # project dependencies
├── .env.example                 # environment variables template
└── README.md
```

This mirrors the routing pipeline described in the Neural Gateway design doc:

```
Request -> Artifact Inspection -> Semantic Parsing -> Task Representation
   -> Feasibility Filtering -> Policy Enforcement -> Bayesian Quality
   -> Pareto Reduction -> Utility Scoring -> Confidence Estimation
   -> Execution Plan -> Route / Escalate / Abstain
```

## Setup (VS Code / local)

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Optional artifact-inspection libraries (`pymupdf`, `Pillow`, `openpyxl`,
`python-pptx`, `mutagen`) are in `requirements.txt` but the router degrades
gracefully if any are missing — it just falls back to prompt-keyword
heuristics for that modality. `ffprobe` (from ffmpeg) is used for
audio/video duration if present on the host `PATH`.

## Prerequisites (ONNX & Vector Embeddings)

Neural Gateway turns each prompt into a vector with **BAAI/bge-large-en-v1.5** and sorts it with three logistic regression classifiers: task, domain and risk. The 8 most similar labelled examples (K-Nearest Neighbors) then settle the smaller details, such as how complex the task is.

Because it uses `fastembed` (ONNX Runtime), it runs **entirely on the CPU** and needs no GPU, no Ollama server and no PyTorch. After the first download it works offline.

1. **Install Python 3.10+**
2. The embedding model is automatically downloaded and cached by `fastembed` on the very first startup. No manual downloading is required.

## Run the Service & UI

The service brings its own screen, drawn in 3D with WebGL2 and no libraries, with Custom Model Allowlisting and Stage 2 LLM execution: the Generate button carries out exactly the plan you were shown, through OpenRouter, and shows the finished answer.

One terminal is enough:

**Terminal 1 (Backend API):**
```bash
uvicorn app.main:app --reload --port 8000 // uvicorn app.main:app --reload --port 8080 if already have something running in that port
```
*(The screen is at **http://127.0.0.1:8000/ui/**, and interactive Swagger docs are at **http://127.0.0.1:8000/docs**)*

**Terminal 2 (only if you prefer the screen inside Streamlit):**
```bash
streamlit run frontend.py   // streamlit run frontend.py --server.port 8505   if already have something running in that port
```

## Example request

```bash
curl -X POST http://127.0.0.1:8000/route \
  -H "Content-Type: application/json" \
  -d '{
    "prompt": "Implement a concurrent web crawler in Python with rate limiting and structured JSON output.",
    "input_formats": ["text"],
    "estimated_tokens": 3000,
    "estimated_output_tokens": 4000,
    "profile_name": "auto"
  }'
```

`estimated_output_tokens` can be left out: the length of the answer is then estimated from the task. `profile_name` is `auto`, which lets the task decide, or one of the weight profiles in `app/core/scoring.py`.

Response shape (abridged):

```json
{
  "abstain": false,
  "escalate_to_human": false,
  "selected_plan": {
    "plan_id": "...",
    "plan_type": "single_model",
    "selected_model": "GPT-5.4",
    "fallback_models": ["Claude-Sonnet-4.6", "Gemini-3-Pro"],
    "verifier_models": [],
    "expected_latency_ms": 2150.4,
    "expected_cost_usd": 0.0182,
    "confidence": 0.61
  },
  "decision_record": { "...": "full auditable trace" },
  "summary_text": "=== Neural Gateway Router Decision === ..."
}
```

To get the answer, send the same prompt to `/execute` with the `plan_id` you were given and your OpenRouter key:

```bash
curl -X POST http://127.0.0.1:8000/execute \
  -H "Content-Type: application/json" -H "x-openrouter-key: $OPENROUTER_API_KEY" \
  -d '{"prompt": "Implement a concurrent web crawler ...", "plan_id": "..."}'
```

To send a file with a request, upload it first and pass its ID in `artifact_ids`:

```bash
curl -X POST "http://127.0.0.1:8000/artifacts?name=contract.pdf" --data-binary @contract.pdf
```

## Endpoints

| Method | Path             | Purpose |
|--------|------------------|---------|
| POST   | `/artifacts`     | Upload a file (up to 20 MB) and get an ID for it |
| POST   | `/route`         | Run the full routing pipeline for a request (Control Plane) |
| POST   | `/execute`       | Carry out a plan through OpenRouter: backups, cascade, stages and reviews (Data Plane) |
| POST   | `/train_parser`  | Dynamically train the vector embedding matrix with a correction |
| POST   | `/outcome`       | Feed an observed outcome back into a model's Task-Conditional Bayesian priors |
| GET    | `/models`        | List the canonical registry (summary view) |
| GET    | `/models/{name}` | Full registry entry for one model |
| POST   | `/models`        | Dynamically add or update a model in the SQLite registry |
| DELETE | `/models/{name}` | Remove a model from the registry |
| GET    | `/versions`      | Current version stamps for every subsystem |
| GET    | `/health`        | Liveness probe |

## The Model Registry (Dynamic SQLite + OpenRouter)

Neural Gateway uses a real-time, dynamic **SQLite database** to store its model registry, making it a production-ready routing engine.

At every start, `app/core/openrouter_sync.py` fetches the current models from the **OpenRouter API**: prices, context sizes, what each model can take in and do, and the Artificial Analysis benchmark indexes where OpenRouter lists them. The indexes are rescaled so that the best model scores 0.97, and a model without a benchmark starts from the average of its tier. `app/core/benchmark_sync.py` then adds a small bonus for the skills that a model's OpenRouter description or **HuggingFace** tags name. It never replaces a benchmark.

Models that nothing is known about stay locked: by default, `NEURAL_GATEWAY_REQUIRE_MEASURED_EVIDENCE=true` keeps them from being picked. The tests need no API key and no network, apart from the embedding models that `fastembed` downloads once.

## The Semantic Vector Parsing Engine

By default, task understanding in Neural Gateway is handled by the **EmbeddingSemanticParser** in `app/core/embedding_parser.py`. It mathematically categorizes requests by computing the Dense Vector against three highly-trained **Logistic Regression Classifiers** (with class balancing) and a local fastembed ONNX model (`BAAI/bge-large-en-v1.5`).

* **Dynamic Training:** You can correct the parser from the **Correct the Semantic Parser** panel in the UI. When you submit a correction, the backend API (`/train_parser`) encodes your exact prompt into a new vector, saves the example to `data/semantic_examples.json` and retrains the three classifiers in the background, with no restart. If a nearly identical prompt is already there (similarity above 0.98), its labels are updated instead of adding a duplicate. The change is not tested automatically, so run the evaluation suite (`scripts/eval_router.py`, 80 labelled prompts) by hand after a batch of corrections.
* **Two-Tier Safety Override Layer:** The system automatically enforces a two-tier safety model: Tier 1 hard regex for severe threats (suicide, `drop table`, `rm -rf`, credential theft) and Tier 2 confidence-gated rules for sensitive domains (medical, legal, finance). The rules can only raise the risk, and no later step can undo them.

## Testing

```bash
pytest tests/ -v
```

## Production requirements

`/execute` calls the models itself, so no separate execution service is needed.
Uploaded files and routed plans are kept by one server process, though: a
deployment with several servers needs a shared store for both, and should
report real outcomes to `/outcome`. The built-in development registry
(`app/models/registry_builder.py`) is made up and only for tests: with the default
`NEURAL_GATEWAY_REQUIRE_MEASURED_EVIDENCE=true` it is never routed to. For live
models, the speed, failure and load figures are typical ones for the tier unless
OpenRouter lists a measured speed, so connect your own monitoring before you rely
on them.

Set `NEURAL_GATEWAY_ADMIN_API_KEY` before enabling the mutable model and outcome
endpoints. 

**Security & File Access Defaults:**
By default, `ALLOW_SERVER_FILE_PATHS` in `app/config.py` is disabled to prevent Path Traversal attacks. Files are uploaded to `POST /artifacts` instead (the UI does this for you), and requests name them by a random ID, never by a path. Uploads are deleted a day later. Put the service behind your own sign-in before you open it to others, because uploading needs no key.

Tests mirror the original design-doc demonstration scenarios: a coding
task, a high-risk legal contract review, audio summarization, an
offensive-security policy denial, a budget-constrained support task,
long-context research with citations, and file-driven conflict detection.

## Design principles (from the spec)

1. **Hard constraints override soft preferences** — feasibility filtering
   runs before any scoring.
2. **Policy is independent of scoring** — governance never hides inside
   utility weights.
3. **Runtime conditions matter** — latency, availability, queue pressure,
   and incident status all feed into routing, not just benchmarks.
4. **Uncertainty is quantified** — Thompson Sampling estimates confidence
   rather than returning a bare point estimate.
5. **Derive signals, don't duplicate them** — everything traces back to
   the canonical registry.
6. **Every decision is reproducible** — each `RoutingDecision` carries a
   reproducibility hash plus per-subsystem version stamps.
7. **Multi-stage workflows get structured planning** — OCR, document QA,
   summarization, etc. can be routed to different specialist models within
   one plan.
8. **Mathematical Purity** — Cost and latency limits are absolute filters, ranking compares the models on the shortlist on a 0 to 1 scale per measure, Bayesian priors never double count observations, and confidence scores explicitly distinguish between Thompson Sampling win-rates and actual predicted task success.

