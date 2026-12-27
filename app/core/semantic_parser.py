"""
Deterministic + Semantic Parsing.

Splits request understanding into two independent tracks:
  - deterministic_extract(): hard, wording-based constraint extraction
    (JSON mode, function calling, web search, OCR, citations, verifier).
  - parse_prompt_to_semantic_struct(): the embedding parser
    (task family, domain, risk, complexity).

parse_task_request() merges artifact inspection + deterministic facts +
semantic inference into the single canonical TaskFeatures object that the
rest of the pipeline consumes.
"""

import re
from dataclasses import replace
from typing import Any, Dict, List, Optional

from app.config import SUPPORTED_FORMATS
from app.core.artifact_inspection import detect_conflicts, inspect_artifacts
from app.core.embedding_parser import apply_safety_overrides, parse_prompt_to_semantic_struct
from app.core.database import get_all_feedback
from app.core.scoring import HIGH_RISK, predict_output_tokens
from app.models.schemas import (
    RequestConstraints,
    StructuredSemanticParse,
    TaskFeatures,
    TenantContext,
)


# Each of these looks for an instruction, and not only for a word: "current" alone would
# also find "electric current", and "review" would find "write a film review".
_ASKS_FOR = {name: re.compile(pattern, re.IGNORECASE) for name, pattern in {
    "json": r"\b(return|respond in|reply in|answer in) (valid |structured |strict )?json\b|\bjson (output|schema)\b|\bstructured json\b"
            r"|\b(return|respond|reply|answer|output|give|provide|extract|format)\b[^.?!\n]{0,80}\b(as|in) (valid |structured |strict )?json\b",
    "function_calling": r"\b(function|tool)[- ]call(s|ing)?\b|\bcall (a|the) (tool|function)\b|\buse (your |the )?tools\b",
    "web_search": r"\b(latest|today|today's|news|search (the web|the internet|online))\b"
                  r"|\bcurrent (price|weather|event|score|rate|affair|version|status|exchange|stock|temperature|president|prime minister|ceo|champion)s?\b"
                  r"|\breal[- ]time (price|weather|score|stock|traffic|information)s?\b",
    "ocr": r"\b(scan|scanned|extract (the )?text|read the document|ocr|handwritten|digiti[sz]e)\b",
    "citations": r"\b(cite|citations?|bibliography)\b|\bwith (sources|references)\b"
                 r"|\b(list|include|provide|give|add|name)( me| your| the| all)* (sources|references)\b",
    "verifier": r"\b(verify|double-check|fact-check|compliance|audit)\b|\breview (this|these|the|my|our|all|every)\b",
}.items()}


def deterministic_extract(prompt: str, input_formats: List[str], estimated_tokens: int) -> Dict[str, Any]:
    asks = {name: bool(pattern.search(prompt)) for name, pattern in _ASKS_FOR.items()}
    return {
        "required_formats": sorted(set(input_formats) | {"text"}),
        "requires_json": asks["json"],
        "requires_function_calling": asks["function_calling"],
        "requires_web_search": asks["web_search"],
        "requires_ocr": asks["ocr"] and any(fmt in input_formats for fmt in ("pdf", "image")),
        "requires_citations": asks["citations"],
        "requires_verifier": asks["verifier"],
        "min_context_window": estimated_tokens,
    }


_COMPLEXITY = ["low", "medium", "high"]


def complexity_from_size(estimated_tokens: int) -> str:
    """The least complex that a request of this length can be."""
    return "high" if estimated_tokens > 150_000 else "medium" if estimated_tokens > 30_000 else "low"


def infer_complexity(prompt: str, estimated_tokens: int, semantic: StructuredSemanticParse) -> str:
    """Conservative task-complexity classification, for when the parser gives none."""
    if complexity_from_size(estimated_tokens) != "low":
        return complexity_from_size(estimated_tokens)

    p = prompt.lower()
    
    # A long piece of work (5 pages or 1,500 words and up), or an explicitly advanced one
    amounts = re.findall(r'\b(\d[\d,]*)[- ](page|word)s?\b', p)
    long_piece = any(int(n.replace(",", "")) >= (5 if unit == "page" else 1500) for n, unit in amounts)
    if long_piece or re.search(r'\b(advanced|massive|huge|expert|in-depth)\b', p):
        return "high"
    high_signals = [
        "entire codebase", "architecture", "multi-file", "multiple files",
        "production ready", "production-ready", "migration", "distributed",
        "concurrent", "refactor", "end-to-end", "e2e", "security audit",
        "threat model", "integration test", "deployment", "all these problems",
        "complicated", "highly difficult", "extremely difficult", "very hard", 
        "hard problem", "complex task", "difficult problem", "a lot of like this",
        "quantum mechanics", "string theory", "advanced physics", "deep learning"
    ]
    medium_signals = [
        "implement", "debug", "review", "test", "design", "analyze",
        "compare", "several", "requirements", "complex",
        "explain", "detail", "theory", "concept", "mechanics", "how does", "why is",
        "difference between", "meaning of"
    ]
    high_count = sum(signal in p for signal in high_signals)
    medium_count = sum(signal in p for signal in medium_signals)
    
    # Two strong signals, or one for a kind of task that is hard by nature
    if high_count >= 2 or (high_count >= 1 and semantic.primary_family in {"coding", "agent", "reasoning"}):
        return "high"
    if medium_count >= 2 or semantic.decomposition_needed or len(prompt) > 200:
        return "medium"
    return "low"


def infer_workflow_profile(primary_family: str, domain: str, input_formats: List[str], prompt: str, complexity: str = "low") -> str:
    p = prompt.lower()
    if domain == "customer_support" or re.search(r"\b(customer support|support (ticket|request|case|agent)s?|help ?desk)\b", p):
        return "customer_support_summarization"
    if domain == "legal" and "contract" in p:
        return "contract_review_intake"
    if primary_family == "coding":
        return "coding_assistant"
    if primary_family == "ocr" and any(fmt in input_formats for fmt in ["image", "pdf"]):
        return "invoice_ocr_pipeline"
    if primary_family == "audio":
        return "real_time_voice_agent" if "real-time" in p else "audio_summary"
    if primary_family == "translation":
        return "multilingual_chat"
    if domain == "research":
        return "research_drafting"
    
    # Default to quality_first for high complexity tasks as per user request
    if complexity == "high":
        return "quality_first"
    if complexity == "medium":
        return "balanced"
        
    return "budget_first"


def parse_task_request(
    prompt: str,
    input_formats: Optional[List[str]] = None,
    estimated_tokens: int = 2000,
    estimated_output_tokens: Optional[int] = None,
    artifact_hints: Optional[List[Dict[str, Any]]] = None,
    request_constraints: Optional[RequestConstraints] = None,
    tenant_context: Optional[TenantContext] = None,
    files: Optional[List[str]] = None,
) -> TaskFeatures:
    rc = request_constraints or RequestConstraints()
    tc = tenant_context or TenantContext()

    # ---- Determine artifacts and formats ----
    if files:
        artifacts = inspect_artifacts(prompt=prompt, artifact_hints=artifact_hints, files=files)
        input_formats = sorted({a.format for a in artifacts} | {"text"})
    else:
        input_formats = input_formats or ["text"]
        bad = [f for f in input_formats if f not in SUPPORTED_FORMATS]
        if bad:
            raise ValueError(f"Unsupported formats: {bad}. Allowed: {SUPPORTED_FORMATS}")
        artifacts = inspect_artifacts(input_formats=input_formats, prompt=prompt,
                                      artifact_hints=artifact_hints)

    # (format validation for user-supplied formats is done above inside the else branch)

    # ---- Conflict detection + semantic aggregation ----
    conflict_flags = detect_conflicts(prompt, artifacts)
    previews = [a.extracted_text_preview for a in artifacts if a.extracted_text_preview]
    extracted_text_summary = " ".join(previews)[:2000] if previews else None
    detected_languages = sorted({a.detected_language for a in artifacts if a.detected_language})
    total_file_size = sum(a.file_size_bytes or 0 for a in artifacts)
    estimated_tokens += sum(a.estimated_tokens for a in artifacts)

    hard = deterministic_extract(prompt, input_formats, estimated_tokens)
    if not hard["requires_ocr"]:
        hard["requires_ocr"] = any(a.format in {"pdf", "image"} and (a.scan_likelihood or 0) >= 0.6 for a in artifacts)

    soft = parse_prompt_to_semantic_struct(prompt)

    # Family alias normalization: map non-canonical names to valid schema values
    FAMILY_ALIASES = {
        "math": "mathematics",
        "general": "chat",       # 'general' is not a valid family
        "creative_writing": "creative",
        "agentic": "agent",
    }
    soft.primary_family = FAMILY_ALIASES.get(soft.primary_family, soft.primary_family)

    # A correction from the memory bank says which kind of task this exact prompt is. What
    # the parser found out about its domain, risk and complexity still holds.
    correction = next((ex["correct_family"] for ex in get_all_feedback()
                       if ex["prompt"].strip().lower() == prompt.strip().lower()), None)
    if correction:
        soft.primary_family = correction
        soft.parser_confidence = 0.99

    # Populate stages and graph if missing
    if not soft.required_stages:
        soft.required_stages = [soft.primary_family]
    if soft.primary_family == "ocr" and "document_qa" not in soft.required_stages:
        soft.required_stages.append("document_qa")

    # ---- Topic-driven domain/document override ----
    from app.core.domain_classifier import classify_domain, RISK_METADATA, LEARNED_DOMAIN_CONFIDENCE_THRESHOLD
    
    # What an attached file turns out to be comes first, the most sensitive file before the
    # others: a contract stays a contract when the prompt calls it a project document.
    topic_to_domain = {
        "legal_contract": ("legal", "high", "regulated_advice", "contract"),
        "financial_document": ("finance", "high", "regulated_advice", "financial_document"),
        "medical_record": ("medical", "high", "regulated_advice", "medical_record"),
        "security_report": ("security", "high", "security_sensitive", "security_report"),
        "research_paper": ("research", "low", "standard", "research_paper"),
        "support_record": ("customer_support", "low", "standard", "support_record"),
    }
    found = [topic_to_domain[a.inferred_topic] for a in artifacts if a.inferred_topic in topic_to_domain]
    if found and soft.domain == "general":
        soft.domain, soft.risk_tier, soft.risk_type, soft.document_type = max(found, key=lambda t: t[1] == "high")

    if soft.domain in ("general", None):
        inferred_domain, conf = classify_domain(prompt)
        if inferred_domain and conf >= LEARNED_DOMAIN_CONFIDENCE_THRESHOLD:
            soft.domain = inferred_domain

    if soft.domain in RISK_METADATA:
        rt, rtype, dtype = RISK_METADATA[soft.domain]
        soft.risk_tier = rt
        soft.risk_type = rtype
        soft.document_type = dtype

    # Domain normalization: 'software' maps to 'general' for routing purposes
    # (identical safety profile; prevents coding tasks being labelled 'software' domain)
    if soft.domain == "software":
        soft.domain = "general"

    complexity = soft.complexity
    if complexity not in _COMPLEXITY:
        complexity = infer_complexity(prompt, estimated_tokens, soft)
    complexity = max(complexity, complexity_from_size(estimated_tokens), key=_COMPLEXITY.index)

    if "audio" in input_formats:
        soft.primary_family = "audio"
        if "audio" not in soft.required_stages:
            soft.required_stages.insert(0, "audio")
    soft.workflow_graph = [{"stage_id": i, "stage_name": stage, "depends_on": [i - 1] if i > 1 else []}
                           for i, stage in enumerate(soft.required_stages, 1)]

    # Only escalate risk for complex tasks in already safety-sensitive domains
    # (prevents coding/math tasks from being falsely escalated to high risk)
    if complexity == "high" and soft.domain in {"medical", "legal", "finance", "security"} and soft.risk_tier == "low":
        soft.risk_tier = "medium"

    # Risk calibration: safe task families in non-sensitive domains default to low risk.
    # The LR/heuristics may over-predict 'medium' or 'high' when training data is noisy.
    SAFE_FAMILIES = {"coding", "mathematics", "translation", "summarization",
                     "extraction", "creative", "chat", "document_qa", "reasoning"}
    SENSITIVE_DOMAINS = {"medical", "legal", "finance", "security"}
    if (soft.primary_family in SAFE_FAMILIES
            and soft.domain not in SENSITIVE_DOMAINS
            and soft.risk_tier in {"medium", "high"}
            and soft.risk_type not in {"regulated_advice", "security_sensitive", "pii_sensitive"}):
        soft.risk_tier = "low"

    # The safety rules have the last word: none of the steps above may undo them.
    apply_safety_overrides(prompt, soft)

    # Code that produces JSON is still an answer in code, so there only the setting counts.
    requires_json = rc.require_json or (hard["requires_json"] and soft.primary_family != "coding")
    if requires_json:
        soft.expected_output = "structured_json"

    workflow_profile = infer_workflow_profile(soft.primary_family, soft.domain, input_formats, prompt, complexity)
    requires_verifier = (
        hard["requires_verifier"]
        or soft.needs_verification
        or soft.risk_tier in HIGH_RISK
        or rc.mandatory_verifier
    )
    safety_sensitive = soft.risk_tier in HIGH_RISK or soft.risk_type in {"regulated_advice", "security_sensitive"}
    if rc.no_web_access and rc.require_web_search:
        raise ValueError("Contradictory constraints: no_web_access and require_web_search cannot both be true.")
    if rc.no_web_access:
        hard["requires_web_search"] = False
    task = TaskFeatures(
        raw_prompt=prompt,
        input_formats=sorted(set(input_formats) | {"text"}),
        estimated_tokens=estimated_tokens,
        estimated_output_tokens=estimated_output_tokens or 0,
        artifacts=artifacts,
        primary_family=soft.primary_family,
        secondary_families=soft.secondary_families,
        required_stages=soft.required_stages,
        workflow_graph=soft.workflow_graph,
        complexity=complexity,
        domain=soft.domain,
        risk_tier=soft.risk_tier,
        risk_type=soft.risk_type,
        required_formats=hard["required_formats"],
        requires_json=requires_json,
        requires_function_calling=hard["requires_function_calling"],
        requires_web_search=hard["requires_web_search"] or rc.require_web_search,
        requires_ocr=hard["requires_ocr"] or rc.require_ocr,
        requires_citations=hard["requires_citations"] or rc.require_citations,
        requires_image_generation=soft.primary_family == "image_generation",
        requires_video_generation=soft.primary_family == "video_generation",
        requires_verifier=requires_verifier,
        min_context_window=hard["min_context_window"],
        expected_output=soft.expected_output,
        ambiguity_score=soft.ambiguity_score,
        safety_sensitive=safety_sensitive,
        actionability=soft.actionability,
        document_type=soft.document_type,
        decomposition_needed=soft.decomposition_needed,
        workflow_profile=workflow_profile,
        parser_confidence=soft.parser_confidence,
        conflict_flags=conflict_flags,
        extracted_text_summary=extracted_text_summary,
        detected_languages=detected_languages,
        total_file_size_bytes=total_file_size,
        request_constraints=rc,
        tenant_context=tc,
    )
    if estimated_output_tokens is None:
        task.estimated_output_tokens = predict_output_tokens(task)
    task.min_context_window += task.estimated_output_tokens  # the answer has to fit in as well
    if rc.max_price_per_million_usd is not None:
        tokens = task.estimated_tokens + task.estimated_output_tokens
        most = rc.max_price_per_million_usd * tokens / 1_000_000
        task.request_constraints = replace(rc, max_cost_usd=min(most, rc.max_cost_usd) if rc.max_cost_usd is not None else most)
    return task
