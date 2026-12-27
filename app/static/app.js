/* ─── SMALL TOOLS FOR THE SCREEN ───────────────────────────── */
const $=(q,el=document)=>el.querySelector(q), all=(q,el=document)=>[...el.querySelectorAll(q)];
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const setMetal=(el,text)=>{ el.textContent=text; el.dataset.t=text; };
const range=el=>el.style.setProperty("--p",(el.value-el.min)/(el.max-el.min));
let toastTimer; function toast(text){ const t=$("#toast"); t.textContent=text; t.classList.add("on"); clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.remove("on"),3200); }
/* light on the glass follows the mouse, and words of metal catch it */
if(!matchMedia("(max-width: 1020px), (hover: none) and (pointer: coarse)").matches){
  addEventListener("pointermove",e=>{ const f=e.target.closest?.(".foil"); if(f){ const b=f.getBoundingClientRect(); f.style.setProperty("--mx",e.clientX-b.left+"px"); f.style.setProperty("--my",e.clientY-b.top+"px"); } const h=$("h1.metal"); if(h){ const b=h.getBoundingClientRect(); h.style.setProperty("--sheen",e.clientX-b.left-130+"px"); } },{passive:true});
}
/* tabs: one row of buttons, one pane for each */
function tabs(row,onShow=()=>{}){
  const list=all("[role=tab]",row), show=(id,focus)=>{ row.style.setProperty("--i",Math.max(0,list.findIndex(b=>b.dataset.tab===id))); list.forEach(b=>{ const on=b.dataset.tab===id; b.setAttribute("aria-selected",on); b.tabIndex=on?0:-1; if(on&&focus) b.focus(); $("#p-"+b.dataset.tab).hidden=!on; }); onShow(id); };
  row.addEventListener("click",e=>{ const b=e.target.closest("[role=tab]"); if(b&&!b.disabled) show(b.dataset.tab); });
  row.addEventListener("keydown",e=>{ const by={ArrowRight:1,ArrowLeft:-1}[e.key]; if(!by) return; const on=list.filter(b=>!b.disabled), i=on.findIndex(b=>b.getAttribute("aria-selected")==="true"); show(on[(i+by+on.length)%on.length].dataset.tab,true); e.preventDefault(); });
  return show;
}
/* numbers under the scene: light sweeps over one that changed, and a share gets a bar */
all(".fact b").forEach(b=>{ let was=b.textContent, at=0; const see=()=>{ const t=b.textContent.trim(), f=b.closest(".fact"), of=/([\d.]+)\s*(?:of|\/)\s*([\d.]+)/.exec(t), share=/([\d.]+)\s*%/.exec(t), now=performance.now(); f.style.setProperty("--w",of&&+of[2]?Math.min(1,of[1]/of[2]):share?Math.min(1,share[1]/100):0); if(t!==was&&now-at>1500){ f.classList.remove("hit"); void f.offsetWidth; f.classList.add("hit"); } if(t!==was) at=now; was=t; }; new MutationObserver(see).observe(b,{childList:true,characterData:true,subtree:true}); });
{ const v=$(".verdict"); let at=0; if(v) new MutationObserver(()=>{ const now=performance.now(); if(now-at<400) return; at=now; v.classList.remove("new"); void v.offsetWidth; v.classList.add("new"); }).observe(v,{childList:true,characterData:true,subtree:true}); }
/* the four drawings get depth: the same lines twice more behind them, and a light that runs along the bright ones */
all(".steps4 article > svg").forEach((svg,n)=>{ const art=document.createElement("div"), deck=document.createElement("div"); art.className="art"; deck.className="deck"; svg.before(art); art.append(deck); for(let i=0;i<2;i++){ const c=svg.cloneNode(true); c.classList.add("under"); deck.prepend(c); } deck.append(svg);
  all(".hard",svg).slice(0,3).forEach((line,i)=>{ const p=line.cloneNode(); p.setAttribute("class","pulse"); p.setAttribute("pathLength","1"); p.style.animationDelay=-(n*0.7+i*0.5)+"s"; line.after(p); });
  const card=svg.closest("article"); card.addEventListener("pointermove",e=>{ if(e.pointerType!=="mouse") return; const b=card.getBoundingClientRect(); card.style.setProperty("--tx",((e.clientX-b.left)/b.width-0.5).toFixed(3)); card.style.setProperty("--ty",((e.clientY-b.top)/b.height-0.5).toFixed(3)); },{passive:true}); card.addEventListener("pointerleave",()=>{ card.style.setProperty("--tx",0); card.style.setProperty("--ty",0); }); });
{ const io=new IntersectionObserver(list=>list.forEach(e=>e.target.classList.toggle("live",e.isIntersecting))); all(".steps4 article").forEach(x=>io.observe(x)); }
/* panels further down swing up as they come into view */
if(!matchMedia("(prefers-reduced-motion: reduce)").matches){ const io=new IntersectionObserver(list=>list.forEach(e=>{ if(e.isIntersecting){ e.target.classList.add("in"); io.unobserve(e.target); } }),{rootMargin:"0px 0px -6% 0px"}); all("#how .foil").forEach((x,i)=>{ x.classList.add("wait"); x.style.setProperty("--d",(x.closest(".steps4")?i%4*70:0)+"ms"); io.observe(x); }); }
const copyText=async(text,said="Copied")=>{ try{ await navigator.clipboard.writeText(text); }catch{ const a=document.createElement("textarea"); a.value=text; a.style.cssText="position:fixed;opacity:0"; document.body.append(a); a.select(); document.execCommand("copy"); a.remove(); } toast(said); };

/* ============================================================
   THE SCREEN
   The same for the live demo and for the app on your computer. Engine is what
   answers: router.js in the demo, api.js next to the real service.
   ============================================================ */
const scene = Scene({ host: $('#scene'), box: $('#box'), words: () => $('#words'), tags: { gates: all('[data-gate]'), core: $('#core') } }).start();
const show = tabs($('.bar [role=tablist]')), short = name => String(name ?? '').split('/').pop();
const state = { registry: Engine.registry, data: null, prompt: '', files: [], allowed: new Set(), busy: false };
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, narrow = () => innerWidth <= 1020;

/* ─── SETTINGS ─────────────────────────────────────────────── */
const limits = { latency: v => (v / 1000).toFixed(0) + ' s', cost: v => '$' + (+v).toFixed(1) };
Object.entries(limits).forEach(([id, say]) => { const el = $('#' + id), put = () => { range(el); $('#' + id + '-out').textContent = say(el.value); }; el.addEventListener('input', put); put(); });
all('.switch').forEach(b => b.addEventListener('click', () => b.setAttribute('aria-checked', b.getAttribute('aria-checked') !== 'true')));
const on = id => $('#' + id).getAttribute('aria-checked') === 'true';

function listFiles() {
  const el = $('#file-list'); el.hidden = !state.files.length;
  el.innerHTML = state.files.map((f, i) => `<button type="button" class="chip" data-drop="${i}" title="Remove">${esc(f.name)} <i>×</i></button>`).join('');
}
$('#attach').addEventListener('click', () => $('#files').click());
$('#files').addEventListener('change', e => { state.files.push(...e.target.files); e.target.value = ''; listFiles(); });
$('#file-list').addEventListener('click', e => { const b = e.target.closest('[data-drop]'); if (b) { state.files.splice(+b.dataset.drop, 1); listFiles(); } });
$('#tries')?.addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) { $('#prompt').value = b.textContent; run(); } });

/* ─── ONE REQUEST ──────────────────────────────────────────── */
let timers = [];
const later = (s, f) => timers.push(setTimeout(f, still ? 0 : s * 1000));
function gates(counts) {
  all('[data-gate]').forEach((el, i) => { const n = $('strong', el); el.classList.remove('on'); if (!counts || counts[i] == null) { n.hidden = true; return; } later([0.05, 0.55, 0.95, 1.35][i], () => { n.textContent = counts[i]; n.hidden = false; scene.measure(); }); });
}
async function run() {
  const prompt = $('#prompt').value, field = $('#prompt'); if (state.busy) return;
  if (!prompt.trim()) { field.classList.add('bad'); field.focus(); toast('Write a request first'); setTimeout(() => field.classList.remove('bad'), 1500); return; }
  const btn = $('#route'), label = btn.innerHTML; state.busy = true; btn.disabled = true; btn.innerHTML = '<i class="spin"></i> Routing…'; timers.forEach(clearTimeout); timers = [];
  $('#verdict').textContent = 'Checking every model against your request…'; ['model', 'conf', 'lat', 'cost'].forEach(k => { $('#f-' + k).textContent = '–'; }); $('#core').classList.add('off'); gates(null); scene.waiting(true);
  if (narrow()) $('#words').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  const from = performance.now();
  try {
    const data = await Engine.route({ prompt, needs: { json: on('need-json'), search: on('need-search'), ocr: on('need-ocr'), cite: on('need-cite') }, latency: +$('#latency').value, cost: +$('#cost').value, tenant: $('#tenant').value, allowed: [...state.allowed], files: state.files });
    state.data = data; state.prompt = prompt; result(data, performance.now() - from);
  } catch (e) {
    scene.rest(); console.error(e); $('#verdict').innerHTML = `<b>The gateway can't be reached.</b> ${esc(e.message)}`; toast('The gateway can\'t be reached'); online();
  } finally { state.busy = false; btn.disabled = false; btn.innerHTML = label; }
}
const chip = (t, c = '') => `<span class="chip ${c}">${t}</span>`, bar = (name, value, share) => `<div><span>${name}</span><b>${value}</b><div class="rod" aria-hidden="true"><i data-w="${share}"></i></div></div>`;
const grow = () => requestAnimationFrame(() => requestAnimationFrame(() => all('.rod i[data-w]').forEach(i => i.style.setProperty('--w', i.dataset.w + '%'))));
const names = ['Registry', 'Feasible', 'After policy', 'Pareto frontier'];

function result(data, ms) {
  const plan = data.selected_plan, stopped = data.abstain || !plan, record = data.decision_record || {}, trace = record.pipeline_trace, task = record.task_summary || {};
  all('.bar [role=tab]').forEach(b => { b.disabled = stopped && (b.dataset.tab === 'answer' || b.dataset.tab === 'teach'); });
  $('#raw').textContent = JSON.stringify(data, null, 2); $('#decided').hidden = stopped; $('#stopped').hidden = !stopped;
  if (stopped) stop(data, record); else {
    const steps = plan.selected_model ? [] : plan.stage_routes || [], several = new Set(steps.map(r => r.selected_model)).size, model = steps.length ? (several > 1 ? `${several} models` : short(steps[0].selected_model)) : short(plan.selected_model), exact = data.exact || { confidence: plan.confidence, cost: plan.expected_cost_usd }, q = plan.explanation?.quality_breakdown;
    const counts = [trace?.registry_models, trace?.feasible_after_filter, trace?.after_policy, trace?.after_pareto].map(v => v ?? 0);
    const quality = q ? [['Contextual fit', q.contextual_mean], ['Workflow fit', q.workflow_fit], ['Domain fit', q.domain_fit], ['Runtime-adjusted mean', q.runtime_adjusted_mean]].map(([n, v]) => [n, clamp(+v || 0)]) : [];
    state.registry = counts[0]; scene.play({ counts, quality: quality.length ? quality.map(v => v[1]) : undefined }); gates(counts);
    later(1.5, () => { $('#f-model').textContent = model; $('#f-conf').textContent = (exact.confidence * 100).toFixed(1) + '%'; $('#f-lat').innerHTML = `${Engine.words.latency(plan.expected_latency_ms)} <small>ms</small>`; $('#f-cost').textContent = Engine.words.cost(exact.cost);
      $('#verdict').innerHTML = `<b>${several > 1 ? `This request has ${steps.length} steps, and ${several} models share them.` : `Routed to ${esc(model)}.`}</b> ${counts[1]} of ${counts[0]} models could do it, ${counts[2]} ${counts[2] === 1 ? 'was' : 'were'} allowed, and ${counts[3]} made the final round.${Engine.demo ? '' : ` Decided in ${ms.toFixed(0)} ms.`}`; });
    later(2.5, () => { $('#core b').textContent = model; $('#core').classList.remove('off'); scene.measure(); });
    $('#c-task').innerHTML = chip(esc(String(task.primary_family ?? 'N/A').replaceAll('_', ' ')), 'bright') + chip(esc(task.domain ?? 'N/A'));
    const strong = v => v === 'high' || v === 'extreme'; $('#c-risk').innerHTML = chip(`<i>Risk</i> ${esc(task.risk_tier ?? 'N/A')}`, strong(task.risk_tier) ? 'dashed' : '') + chip(`<i>Complexity</i> ${esc(task.complexity ?? 'N/A')}`, strong(task.complexity) ? 'dashed' : '');
    $('#hard').hidden = task.complexity !== 'high'; $('#human').hidden = !data.escalate_to_human; $('#human').innerHTML = person(plan, task, record.confidence || {}); $('#cheap').hidden = plan.plan_type !== 'cascade';
    const sized = record.limits || {}, much = n => Number(n || 0).toLocaleString('en-US'); $('#c-size').innerHTML = chip(`<i>Request</i> ${much(sized.estimated_tokens)} tokens`) + chip(`<i>Answer</i> about ${much(sized.estimated_output_tokens)} tokens`);
    const best = short(record.confidence?.winning_model || plan.fallback_models?.[0]);
    $('#sure').textContent = `${steps.length || plan.plan_type !== 'cascade' ? 'It is' : `It is about ${best}, the best-scoring model:`} the share of ${(record.observability?.confidence_sims || 1500).toLocaleString('en-US')} simulated rounds that ${steps.length || plan.plan_type !== 'cascade' ? `${best} won` : 'it won'} against the other finalists${counts[3] > 1 ? ` (${counts[3]} in all)` : ''}. When several models are almost equally good they share the wins, so a low number can also mean many good choices.`;
    $('#cheap').innerHTML = `<b>A small model goes first, because it costs less.</b> ${{ ast_execution: 'The gateway checks that its code is valid Python', json_schema: 'The gateway checks that its answer is valid JSON', non_empty: 'The gateway checks that an answer came back' }[plan.verification_strategy] || 'The gateway checks its answer'}. If the check fails, ${esc(short(plan.fallback_models?.[0]) || 'the next model')} answers.`;
    const checks = [...new Set([...(plan.verifier_models || []), ...steps.flatMap(r => r.verifier_models || [])])]; $('#c-check').hidden = $('#h-check').hidden = !checks.length; $('#c-check').innerHTML = checks.map(m => chip(esc(short(m)))).join('');
    $('#steps').hidden = !steps.length; $('#steps-list').innerHTML = steps.map(r => `<div><span>${esc(String(r.stage_name).replaceAll('_', ' '))}</span><b title="${esc(r.selected_model)}">${esc(short(r.selected_model))}</b></div>`).join('');
    const next = plan.fallback_models?.length ? plan.fallback_models : [...new Set(steps.flatMap(r => r.fallback_models || []))].slice(0, 3); $('#c-next').innerHTML = next.length ? next.map((f, i) => chip(`<i>${i + 1}</i> ${esc(short(f))}`)).join('') : '<p class="hint">No other model is lined up.</p>';
    $('#quality').innerHTML = quality.map(([n, v]) => bar(n, (v * 100).toFixed(1) + '%', v * 100)).join('') || '<p class="hint">No breakdown came with this decision.</p>';
    $('#trace').innerHTML = names.map((n, i) => bar(n, counts[i], counts[0] ? counts[i] / counts[0] * 100 : 0)).join('');
    all('#lock').forEach(el => { el.textContent = model; });
    const put = (id, v) => { const s = $(id); if ([...s.options].some(o => o.value === v || o.text === v)) s.value = v; }; put('#fb-family', task.primary_family); put('#fb-domain', task.domain); put('#fb-risk', task.risk_tier); put('#fb-complexity', task.complexity);
    if ($('#out')) { $('#out').innerHTML = ''; $('#generate').textContent = several > 1 ? 'Generate with the selected models' : 'Generate with the selected model'; }
  }
  $('#taught').hidden = true; show('why'); grow();
}
/* why a person should look, in words */
function person(plan, task, sure) {
  const why = [], danger = task.risk_tier === 'extreme';
  if (danger) why.push('A request like this goes only to the safest models, and always to a person as well.');
  else if (task.domain === 'medical') why.push('It is a medical question, and a wrong answer could hurt someone.');
  if (plan.explanation?.review_note) why.push('This kind of request needs a second model to check the answer, and no check fits in your limits. A higher cost limit or a longer wait makes room for one.');
  if (!why.length && sure.min_confidence_threshold && plan.confidence < sure.min_confidence_threshold) why.push(`The router is ${(plan.confidence * 100).toFixed(0)}% sure of its pick, and it wants ${(sure.min_confidence_threshold * 100).toFixed(0)}% for a request like this.`);
  return (danger ? '<b>If you or someone near you is in danger, please call your local emergency number or someone you trust now.</b> ' : '<b>Worth a look by a person.</b> ') + (why.join(' ') || 'The router isn\'t sure enough about how it read this request.');
}
/* why no model was chosen, in words */
function reason(data) {
  if (data.problem) return { text: data.problem, list: [] };
  const record = data.decision_record || {}, limits = record.limits || {}, able = record.feasibility_reasons || {}, plan = record.plan_constraints || {}, list = Object.entries;
  const overTime = (ms, max, who) => `${who} would take about ${(ms / 1000).toFixed(1)} s, and your limit is ${(max / 1000).toFixed(1)} s. Raise the longest wait to let more models through.`;
  const overCost = (usd, max, who) => `${who} would cost ${usd >= 0.00005 ? `about $${usd.toFixed(4)}, and your limit is $${max.toFixed(5)}` : `more than your limit of $${max.toFixed(6)}`} for this request. Raise the highest cost to let more models through.`;
  switch (record.status) {
    case 'plan_exceeds_hard_constraints': {
      const parts = [];
      if (plan.max_cost_usd != null && plan.expected_cost_usd > plan.max_cost_usd) parts.push(overCost(plan.expected_cost_usd, plan.max_cost_usd, 'The best plan'));
      if (plan.max_latency_ms != null && plan.expected_latency_ms > plan.max_latency_ms) parts.push(overTime(plan.expected_latency_ms, plan.max_latency_ms, 'The best plan'));
      return { text: parts.join(' ') || 'The best plan goes over your limits.', list: [] };
    }
    case 'no_feasible_models': {
      const all = Object.values(able).map(String), late = all.filter(v => v.startsWith('estimated_latency_exceeds_sla')), dear = all.filter(v => /^(estimated_cost_exceeds_budget|exceeds_tenant_remaining_budget)/.test(v)), least = v => Math.min(...v.map(x => parseFloat(x.split(':')[1])).filter(Number.isFinite));
      if (all.length && late.length === all.length) return { text: overTime(least(late), limits.max_latency_ms || 0, 'Even the fastest model'), list: list(able) };
      if (all.length && dear.length === all.length) return { text: overCost(least(dear), limits.max_cost_usd || 0, 'Even the cheapest model'), list: list(able) };
      return { text: 'No model in the registry can do this. The document may be too large, or no model has every skill you asked for within your limits.', list: list(able) };
    }
    case 'no_models_after_policy': return { text: 'Some models could do this, but the rules allow none of them.', notes: record.policy_notes || [], list: list({ ...able, ...(record.policy_reasons || {}) }) };
    case 'policy_abstain': return { text: 'The gateway\'s rules do not allow this request' + (record.deny_reason ? `: ${record.deny_reason.replaceAll('_', ' ')}.` : '.'), notes: record.policy_notes || [], list: [] };
    default: return { text: `Status: ${record.status || 'unknown'}`, list: [] };
  }
}
/* no model was chosen: say where the request stopped, and why */
function stop(data, record) {
  const why = reason(data), n = state.registry, able = Object.keys(record.feasibility_reasons || {}).length, counts = { no_feasible_models: [n, 0, 0, 0], no_models_after_policy: [n, Math.max(0, n - able), 0, 0], policy_abstain: [n, null, 0, null], no_scoreable_models: [n, null, null, null] }[record.status] || [null, null, null, null];
  scene.play({ counts: counts.map((v, i) => v ?? (record.status?.startsWith('http') ? [n, 0, 0, 0][i] : [n, n * 0.6, n * 0.4, 3][i])), pick: false }); gates(counts);
  $('#verdict').innerHTML = `<b>${data.problem ? 'The gateway turned this request down.' : 'No model can take this request.'}</b> ${esc(why.text)}`;
  $('#stopped').innerHTML = `<section class="card foil"><h2>Why it was turned down</h2><p>${esc(why.text)}</p>${why.notes?.length ? `<h3>Notes from the rules</h3>${why.notes.map(t => `<p class="hint">${esc(t)}</p>`).join('')}` : ''}${why.list.length ? `<h3>Why models were left out</h3><div class="scroll"><table><tbody>${why.list.slice(0, 5).map(([m, w]) => `<tr><th scope="row">${esc(m)}</th><td>${esc(w)}</td></tr>`).join('')}</tbody></table></div>${why.list.length > 5 ? `<p class="hint">And ${why.list.length - 5} more.</p>` : ''}` : ''}</section>`;
}
$('#route').addEventListener('click', run);
$('#prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run(); });
$('#copy-raw').addEventListener('click', () => copyText($('#raw').textContent, 'Decision copied')); $('#copy-commands')?.addEventListener('click', () => copyText($('#commands').textContent, 'Commands copied'));

/* ─── CORRECTIONS ──────────────────────────────────────────── */
$('#teach').addEventListener('click', async e => {
  const say = $('#taught'), b = e.currentTarget; b.disabled = true;
  try { const text = await Engine.teach({ prompt: state.prompt, primary_family: $('#fb-family').value, domain: $('#fb-domain').value, risk_tier: $('#fb-risk').value, complexity: $('#fb-complexity').value }); say.className = 'note loud'; say.innerHTML = `<b>${esc(text)}</b>`; }
  catch (x) { say.className = 'note warn'; say.textContent = x.message; }
  say.hidden = false; b.disabled = false; if (Engine.demo) setTimeout(() => { say.hidden = true; }, 4000);
});

/* ─── ONLY ON YOUR COMPUTER: the answer, the models, the API's health ─ */
$('#generate')?.addEventListener('click', async e => {
  const key = $('#key').value.trim(), out = $('#out'), b = e.currentTarget, label = b.innerHTML; if (!key) { out.innerHTML = '<p class="note warn">Enter your OpenRouter API key first.</p>'; $('#key').focus(); return; }
  b.disabled = true; b.innerHTML = '<i class="spin"></i> Generating…'; out.innerHTML = ''; const from = performance.now();
  try {
    const d = await Engine.generate(state.data, key), ms = Math.round(performance.now() - from), says = { true: 'found no problems', false: 'found problems', null: 'gave no clear verdict' };
    const how = d.cascaded ? ' The cheap model\'s answer failed its check, so a backup model answered.' : d.used_backup ? ' The chosen model wasn\'t available, so a backup model answered.' : '';
    out.innerHTML = `${d.needs_human_check ? '<p class="note loud"><b>A person should check this answer</b> before it is used.</p>' : ''}<section class="card foil"><h2>The answer</h2><p>Written by ${esc(short(d.model_used))} in ${(ms / 1000).toFixed(1)} s.${how}</p><div class="answer" style="margin-top:14px"></div><div class="act"><button type="button" class="btn soft" id="copy-answer">Copy the answer</button></div></section>`
      + (d.reviews?.length ? `<section class="card foil"><h2>Checked by other models</h2><div class="rows">${d.reviews.map(v => `<div><span>${esc(short(v.model))}</span><b>${says[v.passed]}</b></div>${v.problems ? `<p class="hint">${esc(v.problems)}</p>` : ''}`).join('')}</div></section>` : '')
      + (d.multi_stage ? `<details class="more foil"><summary>What each step gave</summary><div>${(d.stages || []).map(v => `<h3>${esc(String(v.stage).replaceAll('_', ' '))} <i class="hint">${esc(short(v.model))}</i></h3><pre>${esc(v.output)}</pre>`).join('')}</div></details>` : '');
    $('.answer', out).textContent = d.response || ''; $('#copy-answer').addEventListener('click', () => copyText(d.response || '', 'Answer copied'));
  } catch (x) { out.innerHTML = `<p class="note warn"><b>The answer didn't come.</b> ${esc(x.message)}</p>`; }
  b.disabled = false; b.innerHTML = label;
});
let models = [];
function listModels() {
  const find = $('#allow-find').value.trim().toLowerCase(), rows = models.filter(m => !find || (m.name + ' ' + m.provider).toLowerCase().includes(find));
  $('#allow-list').innerHTML = rows.map(m => `<label><input type="checkbox" value="${esc(m.name)}"${state.allowed.has(m.name) ? ' checked' : ''}><span><i>${esc(m.provider || '?')}</i> ${esc(m.name)}</span></label>`).join('') || `<p>${models.length ? 'No model matches.' : 'The list comes from the API, which isn\'t answering yet.'}</p>`; chosen();
}
function chosen() { $('#allow-count').textContent = state.allowed.size ? state.allowed.size + ' chosen' : 'all'; $('#allow-on').innerHTML = [...state.allowed].map(n => `<button type="button" class="chip bright" data-off="${esc(n)}" title="Remove">${esc(short(n))} ×</button>`).join(''); }
async function online() {
  if (Engine.demo) return; const el = $('#state');
  try { const h = await Engine.health(); el.textContent = 'API online'; el.classList.remove('off'); $('#offline').hidden = true; if (h.registry_models) { state.registry = h.registry_models; if (!state.data && !state.busy) scene.rest(h.registry_models); }
    if (!models.length) { models = (await Engine.models()).sort((a, b) => (a.provider || '').localeCompare(b.provider || '') || a.name.localeCompare(b.name)); listModels(); } }
  catch { el.textContent = 'API offline'; el.classList.add('off'); $('#offline').hidden = false; }
}
if (!Engine.demo) {
  $('#allow-find').addEventListener('input', listModels); $('#allow-list').addEventListener('change', e => { const v = e.target.value; e.target.checked ? state.allowed.add(v) : state.allowed.delete(v); chosen(); });
  $('#allow-on').addEventListener('click', e => { const b = e.target.closest('[data-off]'); if (b) { state.allowed.delete(b.dataset.off); listModels(); } }); listModels(); online(); setInterval(() => { if (!document.hidden) online(); }, 15000);
}
