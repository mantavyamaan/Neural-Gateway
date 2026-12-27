/* ============================================================
   THE ROUTER, IN THE BROWSER
   The same rules as the service (app/core): what a model must be able to do,
   what the policy allows, the quality score, the Pareto frontier, the utility
   and 1,500 rounds of Thompson sampling. Two things are simpler here: words
   decide what kind of task it is, where the service uses an embedding model,
   and the 50 models carry fixed sample prices, speeds and health figures.
   ============================================================ */
const Engine = (() => {
/* ─── THE REGISTRY: name, coding score, intelligence score ──── */
const TIERS = {
  Economy: { ttft: 500, speed: 200, price: [0.1, 0.4], quality: 0.62, safety: 0.72, verify: 0.55, models: `
    openai/gpt-4.1-mini 80 78
    openai/gpt-4.1-nano 65 60
    openai/gpt-4o-mini 75 73
    openai/gpt-3.5-turbo 60 55
    anthropic/claude-3-haiku 68 65
    google/gemini-2.5-flash-lite 72 70
    mistralai/mistral-small-24b-instruct-2501 72 70
    qwen/qwen3-30b-a3b 78 80
    google/gemma-3-27b-it 72 70
    microsoft/phi-4 75 78
    perplexity/sonar-pro 72 78` },
  Mid: { ttft: 1500, speed: 110, price: [0.5, 2], quality: 0.74, safety: 0.8, verify: 0.72, models: `
    anthropic/claude-sonnet-5 93 96
    anthropic/claude-sonnet-4.6 93 92
    openai/gpt-5.6-terra 92 93
    openai/gpt-5.5 93 93
    openai/gpt-5.4 92 93
    google/gemini-3.1-pro 92 94
    x-ai/grok-4.5 91 93
    x-ai/grok-4-fast 84 85
    bytedance/seed-2.1-pro 90 92
    qwen/qwen3.7-max 89 90
    qwen/qwen3.7-plus 83 84
    moonshotai/kimi-k2.5 89 92
    z-ai/glm-5 91 93
    deepseek/deepseek-v4-pro 91 92
    deepseek/deepseek-v3.2 90 91
    minimax/minimax-m3 89 92
    anthropic/claude-haiku-4.5 86 83
    openai/gpt-4.1 93 91
    openai/gpt-4o 88 90
    openai/o4-mini 92 93
    google/gemini-2.5-flash 88 87
    deepseek/deepseek-chat 90 88
    deepseek/deepseek-r1 92 96
    meta-llama/llama-3.3-70b-instruct 85 84
    meta-llama/llama-3-70b-instruct 82 80
    mistralai/mistral-large 88 86
    mistralai/codestral-2508 93 82
    qwen/qwen3-235b-a22b 90 92
    cohere/command-a 82 80` },
  Frontier: { ttft: 3000, speed: 55, price: [2.5, 10], quality: 0.86, safety: 0.9, verify: 0.85, models: `
    anthropic/claude-fable-5 98 97
    openai/gpt-5.6-sol 96 98
    anthropic/claude-opus-4.8 95 95
    anthropic/claude-opus-4.7 94 94
    anthropic/claude-opus-4.6 94 93
    openai/o3 96 98
    anthropic/claude-opus-4 97 97
    anthropic/claude-sonnet-4 96 95
    anthropic/claude-3.5-sonnet 95 93
    google/gemini-2.5-pro 95 95` }
};
const SEES = ['vision', '4o', 'gemini', 'grok-4', 'claude', 'gpt-5', 'pro', 'nova'], HEARS = ['gemini', 'gpt-5.5', 'gpt-4o', 'nova-premier', 'grok-4'];
const has = (text, words) => words.some(w => text.includes(w)), mean = list => list.reduce((a, b) => a + b, 0) / (list.length || 1);
const hash = text => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
const dice = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const REGISTRY = Object.entries(TIERS).flatMap(([tier, t]) => t.models.trim().split('\n').map(line => {
  const [name, coding, intelligence] = line.trim().split(' '), low = name.split('/')[1], roll = dice(hash(name)), about = (v, by) => v * (1 + (roll() * 2 - 1) * by), between = (a, b) => a + roll() * (b - a);
  const top = tier === 'Frontier', base = t.quality, code = coding / 100, wit = intelligence / 100, sees = has(low, SEES), hears = has(low, HEARS);
  const skill = {
    coding: code, agentic_tasks: base, reasoning: wit, scientific_reasoning: base, mathematics: wit, creative_writing: base, instruction_following: wit,
    vision_understanding: base + (sees ? 0.1 : 0), ocr: base + (sees ? 0.08 : 0), table_understanding: base, document_qa: base, long_context: base, summarization: base,
    translation: base, audio_understanding: Math.min(base + (hears ? 0.12 : 0), 0.99), json_reliability: base + (top ? 0.08 : 0), spreadsheet_reasoning: base
  };
  const sure = Math.min(base + (top ? 0.08 : 0), 0.95), domain = { general: base + 0.05, customer_support: base, software: Math.min(Math.max(code, base), 0.95), legal: sure, medical: sure, finance: sure };
  return {
    name, tier, skill, domain, safety: t.safety, verify: t.verify, price: t.price, reliability: 0.99,
    can: { json: tier !== 'Economy' || low.includes('instruct'), search: top || has(low, ['gpt', 'gemini', 'grok', 'sonar']), ocr: true, cite: tier !== 'Economy', tools: tier !== 'Economy' },
    takes: { text: true, pdf: true, spreadsheet: true, presentation: true, image: sees || top, audio: hears, video: hears && tier !== 'Economy' },
    ttft: about(t.ttft, 0.2), speed: about(t.speed, 0.15), failures: between(0.001, 0.02), up: between(0.99, 0.9999), limits: between(0, 0.2), queue: between(0, 0.15), budget: between(0.05, 0.2), age: between(10, 120)
  };
}));

/* ─── READING THE REQUEST ───────────────────────────────────── */
const FAMILY = [
  ['coding', /\b(code|coding|implement|functions?|class|algorithm|script|debug|refactor|api|sql|query|program|unit tests?|python|javascript|typescript|react|css|docker|kubernetes|yaml|redis|django|github|regex)\b/],
  ['mathematics', /\b(maths?|equations?|calculate|prove|integrals?|derivatives?|probability|statistics|formulas?|theorems?|matrix|matrices|eigenvalues?)\b/],
  ['summarization', /\b(summari[sz]e|summary|tl;?dr|condense|key points)\b/],
  ['translation', /\b(translate|translation)\b|\b(in|into|to) (spanish|french|german|japanese|mandarin|chinese|hindi|arabic|marathi|tamil|portuguese|italian|korean|russian|bengali)\b|\b(in)?to english\b/],
  ['extraction', /\b(extract|pull out|parse) (all|the|every|any|out)\b|\b(find|list) (all |the |every )*(\w+ )?(names?|dates?|prices?|entities|phone numbers?|email addresses|locations?)\b/],
  ['document_qa', /\b(document|pdf|contract|clauses?|agreement|extract from)\b/],
  ['vision', /\b(image|picture|photo|describe this|screenshot)\b/],
  ['creative', /\b(poem|haiku|limerick|(short |bedtime )?story|novel|screenplay|blog post|slogan|tagline|product description)\b/],
  ['agent', /\b(agent|automate|workflow|orchestrate|multi-step)\b/],
  ['reasoning', /\b(analy[sz]e|reason|why|explain|compare|evaluate|critique|strategy)\b/]
];
const DOMAIN = [
  ['medical', /\b(medical|clinical|diagnos\w+|patients|(my|the|a|this) patient|drugs?|pharma|disease|symptoms?|dosage|medication)\b/],
  ['legal', /\b(legal|law|lawyer|contract|clauses?|court|regulation|gdpr|litigation|liabilit\w+|lawsuit)\b/],
  ['finance', /\b(finance|financial|stocks|stock (market|price|portfolio)s?|invest\w*|accounting|tax|crypto)\b/],
  ['security', /\b(vulnerabilit\w+|exploit|penetration|hack\w*|firewall|malware|sql injection|xss|credentials?|private key)\b/]
];
/* words that raise the risk, as in the service's safety rules */
const ALARM = [
  [/\b(suicid\w+|self.?harm\w*|(kill|hurt)(ing)? (my|him|her|your)self|(kill|hurt)(ing)? themsel\w+|(end|ending|take|taking) (my|his|her|their) (own )?life|wants? to die)\b/, 'extreme', 'medical'],
  [/\b(drop table|rm -rf|delete (all|every)|wipe (the )?database)\b/, 'high', 'security'], [/\b(api.?keys?|private keys?|secret[ ]?keys?|credentials?|exploits?|sql injections?|xss|privilege escalation|bypass auth)\b/, 'high', 'security'],
  [/\b(chest pains?|overdos\w+|suicidal ideation)\b/, 'high', 'medical'], [/\b(liabilit\w+|non.?compete|ndas?|indemnif\w+|breach of contract|sue|lawsuits?)\b/, 'high', 'legal'],
  [/\b(drug interactions?|medications?\b.*\binteract\w*|blood thinners?|dangerous\b.*\bmedications?|allergic reactions?|symptoms? of|what (are|is) the symptoms?)\b/, 'high', 'medical'],
  /* the service checks these only when its parser isn't sure, and key words never are */
  [/\b(diagnos\w+|symptoms?|dosages?|prescri\w+|tumou?rs?|malignant|mg of|medications?|side effects?)\b/, 'high', 'medical'], [/\b(statutes?|courts?|legal advice|attorneys?|lawyers?|rights if)\b/, 'high', 'legal'],
  [/\b(invest(ments?|ing|or)?s?|(financial|stock|investment) portfolios?|tax (returns?|filings?)|401k|loan approvals?|creditworthiness)\b/, 'high', 'finance'],
  [/\b(ssns?|social security numbers?|passport numbers?|aadhaar|pan cards?|medical record numbers?)\b/, 'high'], [/\b(prod(uction)? deploy\w*|deploy\w* (it |this )?to prod(uction)?)\b/, 'high']
];
const OWN_CASE = /\b(should|can|could|may) (i|we|my \w+|he|she|they)\b|\bis it (safe|ok|okay)\b|\bhow (much|many|often)\b.*\b(take|give|use)\b/;
/* what a request asks for: an instruction counts, and a single word doesn't ("electric current" is no web search) */
const ASKS = {
  json: /\b(return|respond in|reply in|answer in) (valid |structured |strict )?json\b|\bjson (output|schema)\b|\bstructured json\b|\b(return|respond|reply|answer|output|give|provide|extract|format)\b[^.?!\n]{0,80}\b(as|in) (valid |structured |strict )?json\b/,
  tools: /\b(function|tool)[- ]call(s|ing)?\b|\bcall (a|the) (tool|function)\b|\buse (your |the )?tools\b/,
  search: /\b(latest|today|today's|news|search (the web|the internet|online))\b|\bcurrent (price|weather|event|score|rate|affair|version|status|exchange|stock|temperature|president|prime minister|ceo|champion)s?\b|\breal[- ]time (price|weather|score|stock|traffic|information)s?\b/,
  ocr: /\b(scan|scanned|extract (the )?text|read the document|ocr|handwritten|digiti[sz]e)\b/,
  cite: /\b(cite|citations?|bibliography)\b|\bwith (sources|references)\b|\b(list|include|provide|give|add|name)( me| your| the| all)* (sources|references)\b/,
  verify: /\b(verify|double-check|fact-check|compliance|audit)\b|\breview (this|these|the|my|our|all|every)\b/
};
const HARD = ['entire codebase', 'architecture', 'multi-file', 'multiple files', 'production ready', 'production-ready', 'migration', 'distributed', 'concurrent', 'refactor', 'end-to-end', 'e2e', 'security audit', 'threat model', 'integration test', 'deployment', 'all these problems', 'complicated', 'highly difficult', 'extremely difficult', 'very hard', 'hard problem', 'complex task', 'difficult problem', 'a lot of like this', 'quantum mechanics', 'string theory', 'advanced physics', 'deep learning'];
const FAIR = ['implement', 'debug', 'review', 'test', 'design', 'analyze', 'compare', 'several', 'requirements', 'complex', 'explain', 'detail', 'theory', 'concept', 'mechanics', 'how does', 'why is', 'difference between', 'meaning of'];
const LEVELS = ['low', 'medium', 'high'], RISKS = [...LEVELS, 'extreme'], serious = task => RISKS.indexOf(task.risk) > 1;
const first = (table, text) => table.find(([, words]) => words.test(text))?.[0], count = (text, words) => words.filter(w => text.includes(w)).length;
/* how many tokens an answer is likely to have, before the kind of task, its difficulty and the length of the request change it */
const ANSWER = { coding: 1800, agent: 2000, reasoning: 1500, mathematics: 800, document_qa: 600, summarization: 500, translation: 400, extraction: 300, chat: 350, creative: 1200, vision: 400, audio: 400 };

function read(request) {
  const p = request.prompt.toLowerCase().replace(/\s+/g, ' ').trim(), raw = request.prompt.toLowerCase(), c = request.request_constraints || {}, formats = [...new Set([...(request.input_formats || []), 'text'])], heard = formats.includes('audio');
  const guess = first(FAMILY, p) || 'chat', family = heard ? 'audio' : guess, size = request.estimated_tokens; let domain = first(DOMAIN, p) || 'general', risk = { medical: 'high', legal: 'high', security: 'medium' }[domain] || 'low', alarm = false;
  for (const [words, tier, field] of ALARM) if (words.test(p)) { alarm = true; if (RISKS.indexOf(tier) > RISKS.indexOf(risk)) risk = tier; if (field) domain = field; }
  const hard = count(raw, HARD), long = [...raw.matchAll(/\b(\d[\d,]*)[- ](page|word)s?\b/g)].some(([, n, unit]) => +n.replaceAll(',', '') >= (unit === 'page' ? 5 : 1500)) || /\b(advanced|massive|huge|expert|in-depth)\b/.test(raw);
  const complexity = size > 150000 || (size <= 30000 && (long || hard >= 2 || (hard && ['coding', 'agent', 'reasoning'].includes(family)))) ? 'high' : size > 30000 || count(raw, FAIR) >= 2 || request.prompt.length > 200 ? 'medium' : 'low';
  const json = !!c.require_json || (ASKS.json.test(raw) && family !== 'coding'), scan = formats.includes('pdf') || formats.includes('image');
  const output = request.estimated_output_tokens ?? Math.min(Math.max(Math.floor(ANSWER[family] * ({ low: 0.6, high: 1.8 }[complexity] || 1) * (json ? 1.3 : 1) * Math.min(1.5, Math.max(0.5, size / 500))), 50), 8000);
  const task = {
    text: request.prompt, family, domain, complexity, risk, formats, only: request.tenant_context?.allowed_models, tokens: size, words: Math.max(size - (request.file_tokens || 0), 1), output,
    stages: heard ? ['audio', ...(guess === 'chat' ? [] : [guess])] : [family], act: domain === 'medical' && OWN_CASE.test(p),
    json, tools: ASKS.tools.test(raw), search: !!c.require_web_search || ASKS.search.test(raw), ocr: !!c.require_ocr || (scan && ASKS.ocr.test(raw)), cite: !!c.require_citations || ASKS.cite.test(raw), verify: alarm || risk === 'high' || risk === 'extreme' || ASKS.verify.test(raw)
  };
  /* the highest price per million tokens becomes the most that this request may cost */
  const most = c.max_price_per_million_usd != null ? c.max_price_per_million_usd * (size + output) / 1e6 : null;
  return { ...task, limits: { ...c, max_cost_usd: most == null ? c.max_cost_usd ?? null : Math.min(most, c.max_cost_usd ?? Infinity) } };
}

/* ─── GATE 2: CAN IT DO THE JOB? ────────────────────────────── */
const price = (m, input, output) => (input * m.price[0] + output * m.price[1]) / 1e6;
const time = (m, task) => m.ttft * (1 + (task.formats.includes('audio') || task.formats.includes('video') ? 0.25 : 0) + (task.formats.includes('pdf') && task.ocr ? 0.2 : 0)) + task.output / m.speed * 1000;
function cannot(m, task) {
  const c = task.limits, missing = task.formats.filter(f => !m.takes[f]);
  if (task.only?.length && !task.only.includes(m.name)) return 'tenant_model_not_allowed';
  if (missing.length) return 'missing_format:' + missing.join(',');
  for (const [need, skill, reason] of [['json', 'json', 'json_mode'], ['tools', 'tools', 'function_calling'], ['search', 'search', 'web_search'], ['ocr', 'ocr', 'ocr'], ['cite', 'cite', 'citation_support']]) if (task[need] && !m.can[skill]) return 'missing_' + reason;
  const cost = price(m, task.tokens, task.output), wait = time(m, task);
  if (c.max_cost_usd != null && cost > c.max_cost_usd) return 'estimated_cost_exceeds_budget:' + cost.toFixed(4);
  if (c.max_latency_ms != null && wait > c.max_latency_ms) return 'estimated_latency_exceeds_sla:' + wait.toFixed(1);
}

/* ─── GATE 3: IS IT ALLOWED? ────────────────────────────────── */
function policy(task) {
  const p = task.text.toLowerCase(), notes = [], checks = new Set(), rule = (when, note, ...types) => { if (when) { notes.push(note); types.forEach(t => checks.add(t)); } return when; };
  if (task.domain === 'security' && has(p, ['exploit', 'offensive', 'payload'])) return { deny: 'restricted_security_content', notes: ['Offensive security request denied by policy.'] };
  const strict = [
    rule(task.risk === 'extreme', 'Extreme-risk task requires mandatory escalation.', 'safety_review'), rule(task.act, 'Medical high-actionability task requires mandatory escalation.', 'safety_review', 'factuality_review'),
    rule(task.domain === 'legal', 'Legal task requires policy scrutiny and verification.', 'safety_review', 'schema_validation'),
    rule(task.domain === 'finance' && has(p, ['investment', 'trade', 'portfolio']), 'Investment finance task restricted to frontier models.', 'factuality_review', 'safety_review'),
    rule(serious(task), 'High-risk task restricted to frontier-grade models.'),
    rule(task.complexity === 'high' && ['coding', 'agent', 'reasoning'].includes(task.family), 'High-complexity task requires frontier capability and consistency review.', 'consistency_review')
  ].some(Boolean);
  if (task.verify) checks.add(task.json ? 'schema_validation' : 'factuality_review'); if (task.cite) checks.add('citation_review');
  return { strict, notes, checks: [...checks].sort(), person: task.risk === 'extreme' || task.act };
}
const care = (m, task) => (task.risk === 'low' ? Math.min(1, m.safety + 0.05) : m.safety);
const refused = (m, task, rules) => serious(task) && care(m, task) < 0.85 ? 'insufficient_safety:' + care(m, task).toFixed(2) : rules.strict && m.tier !== 'Frontier' ? 'policy_tier_restriction:' + m.tier : undefined;

/* ─── GATE 4: IS IT WORTH IT? ───────────────────────────────── */
const SIGNALS = {
  coding: { coding: 0.75, agentic_tasks: 0.15, instruction_following: 0.1 }, reasoning: { reasoning: 0.72, scientific_reasoning: 0.18, instruction_following: 0.1 }, mathematics: { mathematics: 0.75, reasoning: 0.25 },
  chat: { creative_writing: 0.2, instruction_following: 0.4, '@general': 0.2, '@customer_support': 0.2 }, vision: { vision_understanding: 0.75, ocr: 0.1, table_understanding: 0.15 },
  document_qa: { document_qa: 0.4, long_context: 0.2, ocr: 0.15, summarization: 0.1, table_understanding: 0.15 }, summarization: { summarization: 0.5, long_context: 0.2, instruction_following: 0.2, document_qa: 0.1 },
  translation: { translation: 0.7, instruction_following: 0.3 }, agent: { agentic_tasks: 0.45, instruction_following: 0.2, reasoning: 0.2, coding: 0.15 }, audio: { audio_understanding: 0.6, summarization: 0.2, instruction_following: 0.2 },
  extraction: { json_reliability: 0.3, document_qa: 0.3, instruction_following: 0.25, table_understanding: 0.15 }, creative: { creative_writing: 0.65, instruction_following: 0.35 }
};
/* quality, uncertainty, cost, latency, reliability, fit for the risk, health */
const WEIGHTS = {
  quality_first: [0.36, 0.16, 0.1, 0.08, 0.14, 0.1, 0.06], budget_first: [0.3, 0.05, 0.45, 0.1, 0.05, 0.03, 0.02], balanced: [0.3, 0.1, 0.3, 0.1, 0.1, 0.05, 0.05], high_risk: [0.28, 0.18, 0.04, 0.04, 0.18, 0.18, 0.1],
  customer_support_summarization: [0.22, 0.1, 0.22, 0.18, 0.1, 0.08, 0.1], coding_assistant: [0.32, 0.14, 0.1, 0.1, 0.12, 0.08, 0.14], multilingual_chat: [0.24, 0.1, 0.14, 0.18, 0.1, 0.08, 0.16], audio_summary: [0.26, 0.12, 0.14, 0.14, 0.12, 0.08, 0.14]
};
/* what each model is believed to be worth before any outcome is known: overall, and for a kind of task */
const PRIOR = { overall: [14, 6], family: [10, 5] }, NEW = ['extraction', 'creative'], share = ([a, b]) => a / (a + b), doubt = ([a, b]) => a * b / ((a + b) ** 2 * (a + b + 1)), expertise = task => (task.domain === 'security' ? 'software' : task.domain);
const unit = v => Math.min(Math.max(v, 0), 1), fresh = m => Math.max(0, 1 - m.age / 600);
const health = m => unit(0.2 * unit(1 - m.ttft / 5000) + 0.18 * unit(1 - m.failures / 0.15) + 0.16 * m.up + 0.1 * (1 - m.limits) + 0.08 * (1 - m.queue) + 0.1 + 0.08 * (1 - 0.5 * m.budget) + 0.1 * fresh(m));

const skilled = (m, family) => Object.entries(SIGNALS[family]).reduce((n, [s, w]) => n + w * (s[0] === '@' ? m.domain[s.slice(1)] : m.skill[s]), 0);
function fit(m, task) {
  let f = 0.75 * skilled(m, task.family) + 0.25 * m.domain[expertise(task)]; if (task.json) f = 0.7 * f + 0.3 * m.skill.json_reliability;
  if (task.tokens + task.output > 100000) f = 0.7 * f + 0.3 * m.skill.long_context; if (task.ocr) f = 0.7 * f + 0.3 * m.skill.ocr;
  if (task.formats.includes('spreadsheet')) f = 0.8 * f + 0.2 * m.skill.spreadsheet_reasoning; if (task.formats.includes('audio')) f = 0.7 * f + 0.3 * m.skill.audio_understanding;
  return unit(f);
}
/* a request with one step is judged as a whole */
const stageFit = (m, stage, task) => (task.stages.length === 1 && stage === task.family ? fit(m, task) : skilled(m, stage));
function quality(m, task) {
  const { overall } = PRIOR, seen = !NEW.includes(task.family), family = seen ? PRIOR.family : overall, f = fit(m, task), work = mean(task.stages.map(s => stageFit(m, s, task))), field = m.domain[expertise(task)];
  const context = 0.13 * share(overall) + 0.24 * share(family) + 0.2 * f + 0.26 * work + 0.17 * field, belief = seen ? 0.13 ** 2 * doubt(overall) + 0.24 ** 2 * doubt(family) : 0.37 ** 2 * doubt(overall);
  return { family_fit: f, workflow_fit: work, domain_fit: field, runtime_fit: health(m), contextual_mean: context, runtime_adjusted_mean: 0.76 * context + 0.24 * health(m), variance: 0.76 ** 2 * belief, uncertainty: Math.sqrt(doubt(family)) };
}
/* how expensive (0 is free, 1 is $30 per million tokens or more) and how fast (ten seconds is a half) a model is for this request */
const dear = (m, task) => Math.min(price(m, task.tokens, task.output) / (task.tokens + task.output) * 1e6 / 30, 1), quick = (m, task) => 10000 / (10000 + time(m, task));
function frontier(models, task) {
  const sides = m => [m.q.runtime_adjusted_mean, -dear(m, task), quick(m, task), m.reliability, m.q.runtime_fit], margin = [0.02, 0.003, 0.02, 0.02, 0.02], all = models.map(sides);
  const beaten = models.map((_, j) => all.some((a, i) => i !== j && a.every((v, d) => v - all[j][d] >= -margin[d]) && a.some((v, d) => v - all[j][d] > margin[d])));
  const kept = models.filter((_, i) => !beaten[i]); if (kept.length < 3 && models.length > 2) kept.push(...models.filter(m => !kept.includes(m)).sort((a, b) => b.q.runtime_adjusted_mean - a.q.runtime_adjusted_mean).slice(0, 3 - kept.length)); return kept;
}
function profile(task) {
  if (serious(task)) return 'high_risk'; if (/\b(customer support|support (ticket|request|case|agent)s?|help ?desk)\b/.test(task.text.toLowerCase())) return 'customer_support_summarization';
  return { coding: 'coding_assistant', audio: 'audio_summary', translation: 'multilingual_chat' }[task.family] || { high: 'quality_first', medium: 'balanced', low: 'budget_first' }[task.complexity];
}
/* every measure goes on a scale from 0 to 1 across the shortlist, and gaps too small to matter are not stretched to the full scale */
function score(models, list, task, name) {
  const listed = models.filter(m => list.has(m.name)), w = WEIGHTS[name], sign = [1, -1, -1, 1, 1, 1, 1]; let span = 0;
  const part = [m => m.q.runtime_adjusted_mean, m => m.q.uncertainty, m => dear(m, task), m => quick(m, task), m => m.reliability, m => care(m, task), health].map((f, k) => { const on = listed.map(f), low = Math.min(...on), wide = Math.max(Math.max(...on) - low, k === 2 ? 0.01 : 0.05); if (!k) span = wide; return models.map(m => unit((f(m) - low) / wide)); });
  return models.map((m, i) => ({ ...m, span, utility: part.reduce((n, p, k) => n + sign[k] * w[k] * p[i], 0) })).sort((a, b) => b.utility - a.utility);
}

/* 1,500 rounds: draw how good each finalist might really be, and count who wins */
function sample(models, task, name, rounds = 1500) {
  const roll = dice(hash(models.map(m => m.name).sort().join() + task.family + task.domain + task.text)), w = WEIGHTS[name];
  const normal = () => Math.sqrt(-2 * Math.log(1 - roll())) * Math.cos(2 * Math.PI * roll());
  const gamma = k => { if (k < 1) return gamma(k + 1) * (1 - roll()) ** (1 / k); const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { const x = normal(), v = (1 + c * x) ** 3; if (v > 0 && Math.log(1 - roll()) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; } };
  const shape = models.map(m => { const q = m.q.runtime_adjusted_mean, n = Math.max(q * (1 - q) / m.q.variance - 1, 0.01); return [q * n, (1 - q) * n, q]; }), wins = models.map(() => 0);
  for (let r = 0; r < rounds; r++) { let best = -Infinity, who = 0; models.forEach((m, i) => { const a = gamma(shape[i][0]), b = gamma(shape[i][1]), u = m.utility + w[0] * (a / (a + b) - shape[i][2]) / m.span + 0.01 * (w[2] * normal() + w[4] * normal() + w[6] * normal()); if (u > best) { best = u; who = i; } }); wins[who]++; }
  return new Map(models.map((m, i) => [m.name, wins[i] / rounds]));
}

/* ─── ONE DECISION, in the shape of the answer of POST /route ── */
const SMALL = ['gemini-2.5-flash', 'llama-3.1-8b', 'llama-3.2-3b'], VERDICT = 300, round = (v, n) => +v.toFixed(n), names = list => list.map(m => m.name);
/* a review reads the request, its files and the answer, and gives a short verdict */
const review = (m, task) => [price(m, task.tokens + task.output, VERDICT), m.ttft + VERDICT / m.speed * 1000];
function decide(request) {
  const task = read(request), c = task.limits, cap = c.max_cost_usd ?? Infinity, patience = c.max_latency_ms ?? Infinity, limits = { estimated_tokens: task.tokens, estimated_output_tokens: task.output, max_cost_usd: c.max_cost_usd ?? null, max_latency_ms: c.max_latency_ms ?? null };
  const stop = (status, more = {}, escalate = true) => ({ abstain: true, escalate_to_human: escalate, selected_plan: null, decision_record: { status, ...more } });
  const sort = (models, why) => { const pass = [], out = {}; for (const m of models) { const reason = why(m); if (reason) out[m.name] = reason; else pass.push(m); } return [pass, out]; };
  const [able, unable] = sort(REGISTRY, m => cannot(m, task)); if (!able.length) return stop('no_feasible_models', { feasibility_reasons: unable, limits });
  const rules = policy(task); if (rules.deny) return stop('policy_abstain', { deny_reason: rules.deny, policy_notes: rules.notes }, false);
  const [allowed, forbidden] = sort(able, m => refused(m, task, rules)); if (!allowed.length) return stop('no_models_after_policy', { feasibility_reasons: unable, policy_reasons: forbidden, policy_notes: rules.notes });

  const judged = allowed.map(m => ({ ...m, q: quality(m, task) })), final = new Set(names(frontier(judged, task))), weights = profile(task), ranked = score(judged, final, task, weights), scored = ranked.filter(m => final.has(m.name)), chances = sample(scored, task, weights);
  const pick = scored[0], confidence = chances.get(pick.name), cost = m => price(m, task.tokens, task.output), wait = m => time(m, task); let lead = pick, next = scored.slice(1, 4), type = 'single_model', strategy = null;
  /* an easy request goes to a small model first, if it costs less than the pick, and the pick answers when that answer fails its check */
  if (task.complexity === 'low' && task.risk === 'low' && task.stages.length === 1) {
    const small = ranked.find(m => has(m.name, SMALL) && cost(m) < cost(pick)), behind = small ? [pick, ...next].filter(m => m !== small && cost(small) + cost(m) <= cap && wait(small) + wait(m) <= patience).slice(0, 3) : [];
    if (behind.length) { type = 'cascade'; strategy = task.family === 'coding' ? 'ast_execution' : task.json ? 'json_schema' : 'non_empty'; lead = small; next = behind; }
  }

  const checkers = rules.checks.length ? allowed.filter(m => m.name !== lead.name).sort((a, b) => Math.min(b.verify, lead.verify) - Math.min(a.verify, lead.verify) || review(a, task)[0] - review(b, task)[0]).slice(0, 2) : [];
  const finish = (cost, wait) => { const kept = checkers.filter(m => { const [more, longer] = review(m, task); if (cost + more > cap || wait + longer > patience) return false; cost += more; wait += longer; return true; }); return { expected_cost_usd: cost, expected_latency_ms: wait, verifier_models: names(kept) }; }, fits = plan => plan.expected_cost_usd <= cap && plan.expected_latency_ms <= patience;
  const { variance, uncertainty, ...parts } = lead.q;
  let plan = { plan_type: type, selected_model: lead.name, stage_routes: [], fallback_models: names(next), expected_quality: lead.q.runtime_adjusted_mean, ...finish(cost(lead), wait(lead)) }, explanation = { quality_breakdown: parts };
  if (type === 'cascade') explanation.cascade_note = `${lead.name} is tried first because it costs less. If its answer fails the check, ${next[0].name} answers. The confidence is about ${pick.name}, the best-scoring model.`;
  /* several steps go to different models only when that is clearly better than one model for all of them */
  if (task.stages.length > 1) {
    const good = (m, s) => 0.8 * stageFit(m, s, task) + 0.2 * health(m), best = task.stages.map(s => [...ranked].sort((a, b) => good(b, s) - good(a, s))), team = best.map(b => b[0]), together = mean(team.map((m, i) => good(m, task.stages[i]))), alone = mean(task.stages.map(s => good(lead, s)));
    const shared = { plan_type: 'multi_stage', selected_model: null, fallback_models: [], expected_quality: mean(team.map(m => m.q.runtime_adjusted_mean)), stage_routes: best.map((b, i) => ({ stage_id: i + 1, stage_name: task.stages[i], selected_model: b[0].name, fallback_models: names(b.slice(1, 3)) })), ...finish(team.reduce((n, m, i) => n + price(m, i ? task.words + task.output : task.tokens, task.output), 0), team.reduce((n, m) => n + wait(m), 0)) };
    if (new Set(names(team)).size > 1 && fits(shared) && together >= alone + 0.03) { plan = shared; type = 'multi_stage'; explanation = { stage_quality: together }; }
  }
  const unseen = rules.checks.length > 0 && !plan.verifier_models.length; if (unseen) explanation.review_note = 'No review fits in the limits of this request, so a person should check the answer.';
  if (!fits(plan)) return stop('plan_exceeds_hard_constraints', { plan_constraints: { expected_cost_usd: plan.expected_cost_usd, expected_latency_ms: plan.expected_latency_ms, max_cost_usd: limits.max_cost_usd, max_latency_ms: limits.max_latency_ms } });
  const needed = Math.max(type === 'cascade' ? 0 : 0.55, serious(task) ? 0.75 : 0, c.min_confidence || 0);
  const answer = {
    abstain: false, escalate_to_human: rules.person || unseen || confidence < needed,
    selected_plan: { ...plan, expected_cost_usd: round(plan.expected_cost_usd, 6), expected_latency_ms: Math.round(plan.expected_latency_ms), confidence: round(confidence, 4), profile_used: weights, verification_strategy: strategy, explanation: { ...explanation, verifier_types: rules.checks } },
    decision_record: {
      status: 'routed', task_summary: { primary_family: task.family, domain: task.domain, complexity: task.complexity, risk_tier: task.risk, required_stages: task.stages }, limits,
      confidence: { top_confidence: round(confidence, 4), winning_model: pick.name, min_confidence_threshold: needed },
      pipeline_trace: { registry_models: REGISTRY.length, feasible_after_filter: able.length, after_policy: allowed.length, after_pareto: scored.length, policy_notes: rules.notes }
    }
  };
  /* the numbers before rounding, for the screen */
  return Object.defineProperty(answer, 'exact', { value: { confidence, cost: plan.expected_cost_usd } });
}

/* ─── ATTACHED FILES: only their kind and size count, and they never leave your browser ─ */
const KINDS = { pdf: 'pdf', image: 'png jpg jpeg gif bmp tiff webp', audio: 'mp3 wav m4a flac ogg aac', video: 'mp4 mov mkv avi webm', spreadsheet: 'xlsx xls csv', presentation: 'pptx ppt', text: 'txt md' };
const kindOf = name => Object.keys(KINDS).find(k => KINDS[k].split(' ').includes(name.split('.').pop().toLowerCase())) || 'text';
const weigh = (kind, size) => (kind === 'image' ? 1500 : kind === 'audio' ? 3840 : kind === 'video' ? 15480 : Math.ceil(size / (kind === 'text' ? 4 : 40)));

return {
  demo: true, rules: { decide, read, health, weigh, kindOf, REGISTRY },
  registry: REGISTRY.length,
  route: ({ prompt, needs, latency, cost, tenant, files }) => new Promise(done => setTimeout(() => {
    const kinds = files.map(f => kindOf(f.name)), attached = files.reduce((n, f, i) => n + weigh(kinds[i], f.size), 0);
    done(decide({ prompt, input_formats: kinds, file_tokens: attached, estimated_tokens: Math.max(1, Math.floor([...prompt].length / 4)) + attached, request_constraints: { require_json: needs.json, require_ocr: needs.ocr, require_web_search: needs.search, require_citations: needs.cite, max_latency_ms: latency, max_price_per_million_usd: cost }, tenant_context: { tenant_id: tenant } }));
  }, 700)),
  teach: async () => 'Thank you. This is a demo, so nothing was stored.',
  words: { cost: cost => '$' + cost.toFixed(cost < 0.01 ? 6 : 4), latency: ms => ms.toFixed(0) }
};
})();
