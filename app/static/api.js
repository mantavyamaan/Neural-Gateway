/* ============================================================
   THE GATEWAY'S OWN API
   Everything the screen asks for goes to the FastAPI service it came from.
   ============================================================ */
const Engine = (() => {
  const post = (path, body, headers = {}) => fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const length = text => [...text].length;
  const short = text => (text.length > 300 ? text.slice(0, 300) + '…' : text);

  const detail = text => { try { const d = JSON.parse(text).detail; return typeof d === 'string' ? d : JSON.stringify(d ?? text); } catch { return text; } };

  /* the service keeps each attached file and answers with an ID and a size */
  async function upload(files) {
    const kept = [];
    for (const file of files) {
      const r = await fetch('/artifacts?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
      if (!r.ok) return { problem: `${file.name} could not be uploaded: ${short(detail(await r.text()))}`, status: r.status };
      kept.push(await r.json());
    }
    return { ids: kept.map(k => k.artifact_id) };
  }

  async function route({ prompt, needs, latency, cost, tenant, allowed, files }) {
    const sent = await upload(files);
    if (sent.problem) return { abstain: true, decision_record: { status: 'http_' + sent.status }, problem: sent.problem };
    const request = {
      prompt, estimated_tokens: Math.max(1, Math.floor(length(prompt) / 4)),
      request_constraints: { require_json: needs.json, require_ocr: needs.ocr, require_web_search: needs.search, require_citations: needs.cite, max_latency_ms: latency, max_price_per_million_usd: cost },
      tenant_context: { tenant_id: tenant, ...(allowed.length ? { allowed_models: allowed } : {}) },
      ...(sent.ids.length ? { artifact_ids: sent.ids } : {})
    };
    const r = await post('/route', request);
    if (!r.ok) return { abstain: true, decision_record: { status: 'http_' + r.status }, problem: `The gateway answered with error ${r.status}: ${short(detail(await r.text()))}` };
    return Object.defineProperty(await r.json(), 'request', { value: request });
  }

  /* the plan's ID makes the service carry out exactly what the screen shows, with the same limits and files */
  async function generate(data, key) {
    const r = await post('/execute', { ...data.request, plan_id: data.selected_plan.plan_id }, { 'x-openrouter-key': key });
    if (r.ok) return r.json();
    throw new Error(short(detail(await r.text())));
  }

  return {
    demo: false, registry: 50, route, generate,
    health: async () => { const r = await fetch('/health'); if (!r.ok) throw new Error(r.status); return r.json(); },
    models: async () => { const r = await fetch('/models'); return r.ok ? r.json() : []; },
    teach: async body => { const r = await post('/train_parser', body); if (!r.ok) throw new Error('The correction was not accepted: ' + short(detail(await r.text()))); return 'Thank you. The parser is learning from your correction now, which takes a moment.'; },
    words: { cost: cost => '$' + cost.toFixed(cost < 0.01 ? 6 : 4), latency: ms => ms.toFixed(0) }
  };
})();
