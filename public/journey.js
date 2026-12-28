'use strict';
// The journey: your prompt travels down a line, stop by stop, and the view follows it.
// Claude Code is the program on your computer. Claude is the AI model it talks to.
let LANES = [
  ['you', 'You', '💬', 'prompt'], ['hooks', 'Hooks', '🪝', 'hooks'], ['context', 'Context', '📚', 'context'],
  ['tools', 'Tools', '🔧', 'tools'], ['request', 'Requests', '📤', 'request'], ['claude', 'Claude', '🧠', 'think'],
];
// What the setup check found, and which of it is shown. Everything is, unless you remove it.
const PLACE = { local: 'This computer', network: 'Your network', cloud: 'Internet', unknown: 'Location unknown' };
const Rig = { d: null, off: new Set(), at: 0 };
try { Rig.off = new Set(JSON.parse(localStorage.getItem('hidden') || '[]')); } catch { /* none hidden */ }
const pinned = id => !Rig.off.has(id);
const proxyOn = () => (Rig.d?.proxy && pinned('tool-' + Rig.d.proxy.name) ? Rig.d.proxy : null);
const appOf = id => { const r = Rig.d?.running.find(x => x.id === id); return r && pinned('app-' + r.app) ? r.app : ''; };
// The apps Claude Code is open in, each with its terminals.
const myApps = () => { const m = new Map(); for (const r of Rig.d?.running || []) if (pinned('app-' + r.app)) m.set(r.app, [...(m.get(r.app) || []), r]); return [...m]; };
async function loadRig(fresh) { Rig.d = await get('/api/setup' + (fresh ? '?fresh=1' : '')); Rig.at = Date.now(); useRig(); return Rig.d; }
function pin(id, on) { on ? Rig.off.delete(id) : Rig.off.add(id); store.set('hidden', JSON.stringify([...Rig.off])); useRig(); Atlas.paint(); }
// A proxy that carries your requests gets its own column, between Requests and Claude.
function useRig() {
  const p = proxyOn(), had = LANES.find(l => l[0] === 'proxy')?.[1], app = S.session + JSON.stringify(myApps().map(([a, l]) => [a, l.map(r => r.id + r.folder)]));
  if (had !== p?.name) { LANES = LANES.filter(l => l[0] !== 'proxy'); if (p) LANES.splice(5, 0, ['proxy', p.name, '🗜️', 'proxy']); J.id = ''; }
  const sig = LANES.map(l => l[1]).join() + app + p?.where;
  if (sig === Rig.sig) return;
  Rig.sig = sig; laneHeads(); Space.lanes();
  if (S.data && J.view !== 'map') render();
}
const laneText = l => ' ' + l[1];
// You at the top, then each app, then the terminals open in it. The one on screen is marked.
function youBox(l) {
  return h('div', { class: 'youbox' }, h('button', { class: 'yb-you', title: 'What happens here?', onclick: () => openLane(l[3]) }, h('span', { 'aria-hidden': 'true' }, l[2]), laneText(l)),
    h('div', { class: 'yb-list' }, ...myApps().flatMap(([app, list]) => [h('div', { class: 'yb-app' }, app), ...list.map(r => h('button', { class: 'yb-row', 'aria-pressed': String(r.id === S.session), title: `Show the session in ${r.folder}`, onclick: () => { if (r.id !== S.session) { setFollow(false); S.replay = false; open(r.id); } } }, r.folder || 'Terminal'))])));
}
const openLane = stage => { if (stage === 'proxy') return showSetup(); S.stage = stage; S.sel = null; render(); };
function laneHeads() {
  if (!$('lanes')) return;
  const p = proxyOn();
  $('lanes').replaceChildren(h('div', { class: 'band b-code' }, '💻 Claude Code ', h('small', {}, 'the program on your computer')), ...(p ? [h('div', { class: 'band b-proxy' }, h('small', {}, PLACE[p.where]))] : []), h('div', { class: 'band b-ai' }, '✨ Claude ', h('small', {}, 'the AI model')),
    ...LANES.map(l => l[0] === 'you' && myApps().length ? youBox(l) : h('button', { class: 'lane l-' + l[0], title: 'What happens here?', onclick: () => openLane(l[3]) }, h('span', { 'aria-hidden': 'true' }, l[2]), laneText(l))));
  const box = document.querySelector('.youbox'); $('lanes').style.height = box ? Math.max(84, box.offsetHeight + 18) + 'px' : '';
}
let LANE_W = 230, CARD_W = 180;
const PAD = 34, TOP = 104, GAP = 34, OPEN_W = 310;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const store = { get: (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const shown = k => store.get('show-' + k, 'yes') === 'yes';
const M = { cur: store.get('currency', 'GBP'), rates: { USD: 1, GBP: 0.78278, EUR: 0.93502, date: '2026-12-24' } };
const J = { hurry: false, all: store.get('expand', '') === 'yes', flip: new Set(), id: '', list: [], els: new Map(), len: [], d: '', at: 0, target: 0, L: 0, camera: true, timer: null, speed: [0.25, 0.5, 1, 2, 4].includes(Number(store.get('speed', 1))) ? Number(store.get('speed', 1)) : 1, hover: null, raf: 0, last: 0, view: store.get('view', 'journey'), auto: 0 };

const PLANS = { pro: ['Pro', 20], max: ['Max', 100], ultra: ['Ultra', 200], own: ['My own price', 0] };
M.mode = store.get('mode', 'api'); M.plan = store.get('plan', 'pro'); M.own = Number(store.get('own', 0)) || 0;   // own is in the chosen currency
// In subscription mode a cost is this prompt's share of your monthly fee, by how much of your last 30 days it used.
function share() { const fee = M.plan === 'own' ? M.own / M.rates[M.cur] : PLANS[M.plan]?.[1] || 0; return M.rates.month > 0 ? fee / M.rates.month : null; }
function money(usd) {
  if (usd == null) return 'price unknown';
  if (M.mode === 'plan') { const f = share(); if (f == null) return 'still counting'; usd *= f; }
  const v = usd * M.rates[M.cur], small = v > 0 && v < 0.1;
  if (v > 0 && v < 0.0001) return 'under ' + fmt(0.0001, 4);
  return fmt(v, small ? 4 : 2);
}
const fmt = (v, n) => new Intl.NumberFormat(undefined, { style: 'currency', currency: M.cur, currencyDisplay: 'narrowSymbol', minimumFractionDigits: n, maximumFractionDigits: n }).format(v);
const extra = usd => (M.rates.background > 0 && shown('background') ? usd * M.rates.background : null);

// Joins events into stops, so a turn reads as a journey rather than a list.
function stops(t, live) {
  if (t.folded) return foldedStops(t);
  const ev = [...t.events.filter(e => e.kind === 'prompt'), ...t.events.filter(e => e.kind !== 'prompt')], out = [];
  let cost = 0, written = 0, req = null;
  const push = (e, type, lane, id = e.id) => { const s = { turn: t, id, type, lane, round: e.round, items: [], cost: 0, total: cost, written, ctx: out.at(-1)?.ctx, est: e.est }; out.push(s); return s; };
  // Claude always takes part between a request and whatever happens next, even when it showed no thinking.
  const claudeActs = (e, what) => { if (req && e.round === req.round && ['request', 'via'].includes(out.at(-1)?.type)) { const s = push(req, what, 'claude', 'act-' + req.id); s.items.push(req); s.ctx = req.ctx; } };
  for (const e of ev) {
    const type = { prompt: 'prompt', thinking: 'thinking', note: 'note', reply: 'reply', request: 'request', side: 'side', interrupt: 'end', done: 'end' }[e.kind] || { hooks: 'hooks', context: 'context', tools: 'tools', done: 'end' }[e.stage];
    const lane = { prompt: 'you', reply: 'you', end: 'you', hooks: 'hooks', context: 'context', tools: 'tools', request: 'request', side: 'request' }[type] || 'claude';
    if (type === 'tools' && e.kind === 'tool') claudeActs(e, 'chose');
    if (type === 'reply') claudeActs(e, 'wrote');
    let s = out.at(-1);
    if (type === 'end' && s?.type === 'reply') { s.end = e; continue; }
    if (!(s && s.type === type && s.round === e.round && ['hooks', 'context', 'thinking'].includes(type))) s = push(e, type, lane);
    s.items.push(e);
    const c = (e.cost || 0) + (e.agent?.cost || 0);
    s.cost += c; cost += c; written += e.usage?.output || 0;
    s.total = cost; s.written = written; s.ctx = e.ctx ?? s.ctx; s.est = e.est && e.kind !== 'reply';
    if (e.cost === null) s.unpriced = true;
    if (type === 'request') { req = e; if (proxyOn()) { const v = push(e, 'via', 'proxy', 'via-' + e.id); v.items.push(e); v.ctx = s.ctx = e.ctx; } }
  }
  const end = out.at(-1);
  if (live && ['request', 'via'].includes(end?.type) && end.items[0].status === 'waiting') { const s = push(req, 'working', 'claude', 'act-' + req.id); s.items.push(req); s.ctx = req.ctx; s.est = true; }
  return out;
}

// A prompt with its steps tucked away: the prompt, one summary box, and the reply.
function foldedStops(t) {
  const at = { turn: t, round: 1, written: t.stats.output, ctx: t.ctx, unpriced: t.stats.unpriced > 0 }, prompt = t.events.find(e => e.kind === 'prompt'), reply = t.events.find(e => e.kind === 'reply'), end = t.events.find(e => e.stage === 'done');
  const out = [{ ...at, id: prompt.id, type: 'prompt', lane: 'you', items: [prompt], cost: 0, total: 0, written: 0, ctx: prompt.ctx, est: true },
    { ...at, id: 'fold-' + t.n, type: 'fold', lane: 'request', items: [{ id: 'fold-' + t.n, kind: 'fold', label: 'Steps' }], cost: t.total, total: t.total }];
  if (reply) out.push({ ...at, id: reply.id, type: 'reply', lane: 'you', items: [reply], cost: 0, total: t.total, end });
  else if (end) out.push({ ...at, id: end.id, type: 'end', lane: 'you', items: [end], cost: 0, total: t.total });
  return out;
}
function unfold(n, on) { on ? S.shut.delete(n) : S.shut.add(n); refresh(); }

const line = (icon, text, extra, cls = '') => h('div', { class: 'jl ' + cls }, h('span', { class: 'ji', 'aria-hidden': 'true' }, icon), h('span', { class: 'jt' }, text), extra ? h('span', { class: 'jx num' }, extra) : null);
const toolName = n => n.replace(/^mcp__(.+?)__(.+)$/, (_, a, b) => `${b} (${a.replace(/_/g, ' ')})`);
// What a tool is working on: its file, or a short description.
const toolWhat = e => { const f = e.files?.[0]; return f && f.how !== 'guessed' ? String(f.path).split(/[\\/]/).filter(Boolean).pop() || '' : e.detail || ''; };
// What is happening at a step, in a few words, with a detail if there is one.
const DOING = { Read: 'Reading', Edit: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing', Write: 'Writing', Grep: 'Searching', Glob: 'Finding files' };
function sayOf(s, n) {
  const e = n?.e || s.items[0], what = toolWhat(e), cut = x => (x.length > 60 ? x.slice(0, 59) + '…' : x);
  if (n?.kind === 'page') return [`Adding ${n.text} to the conversation`, ''];
  if (s.type === 'tools') {
    if (e.asked && e.status === 'running' && J.live) return ['Waiting for your permission', cut(what)];
    const [a, b] = e.agent ? ['Using a subagent', e.agent.type] : DOING[e.tool] ? (['Grep', 'Glob'].includes(e.tool) ? [DOING[e.tool], what] : [`${DOING[e.tool]} ${what || 'a file'}`, '']) : { Bash: ['Running a command', what], PowerShell: ['Running a command', what], WebFetch: ['Opening a web page', what], WebSearch: ['Searching the web', what] }[e.tool] || (e.tool ? ['Using ' + toolName(e.tool), what] : [e.label, '']);
    return [a, cut((e.status === 'error' ? 'Failed · ' : '') + b)];
  }
  if (s.type === 'context') { const names = s.items.flatMap(x => (x.files?.length ? x.files.map(f => toolWhat({ files: [f] })) : [x.label])); return ['Adding to the conversation', cut(names.join(', '))]; }
  return [{ prompt: 'Your prompt', hooks: 'Running hooks', request: `Sending request ${e.round} to Claude`, via: `Passing through ${proxyOn()?.name || 'the proxy'}`, thinking: 'Claude is thinking', note: 'Claude sent an update', side: 'Side request', chose: 'Claude chose a tool', wrote: 'Claude is writing', working: 'Claude is working', reply: 'Claude replied' }[s.type] || title(s), ''];
}
const title = s => {
  const e = s.items[0], n = s.items.length, bad = s.items.some(x => x.status === 'error') ? '✕ ' : '';
  if (s.type === 'tools') return s.items.some(x => x.asked && x.status === 'running') && J.live ? '✋ Needs your permission' : bad + (e.agent ? `Subagent: ${e.agent.type}` : toolName(e.tool || e.label));
  if (s.type === 'fold') return `${plural(s.turn.stats.requests, 'request')}, ${plural(s.turn.stats.tools, 'tool')}`;
  if (s.type === 'via') return proxyOn()?.name || 'Proxy';
  if (s.type === 'prompt' && S.data.chapters) return `${s.turn.n}. ${s.turn.title}`;
  return { prompt: 'Your prompt', hooks: bad + (n > 1 ? `${n} hook steps` : e.label.replace(/^Hook ran: /, '')), context: n > 1 ? `${n} things added` : e.label, request: `Request ${e.round}`, thinking: 'Thinking', note: 'Progress update', side: 'Side request',
    chose: 'Chose a tool', wrote: 'Wrote the reply', working: 'Claude is working', reply: s.end ? '🏁 Reply' : 'Reply' }[s.type] || e.label;
};
const aside = s => {
  const e = s.items[0];
  if (J.live && (s.type === 'tools' || (s.type === 'working' && s.id === J.list.at(-1)?.id))) { const r = s.type === 'working' ? e : s.items.find(x => x.status === 'running'); if (r) return h('span', { class: 'tick num', 'data-since': r.started || r.ts }); }
  if (s.type === 'fold') return money(s.cost);
  if (s.type === 'request') return e.made ? '+' + k(e.made.added.tokens) : '';
  const total = s.items.reduce((a, x) => a + (x.ms || 0), 0);
  return ['tools', 'thinking'].includes(s.type) && total ? dur(total) : s.type === 'context' ? '~' + k(s.items.reduce((a, x) => a + (x.size || 0), 0)) : '';
};
// What shows once a box is opened.
function body(s, live) {
  const e = s.items[0], more = (list, max, f) => [...list.slice(0, max).map(f), list.length > max ? h('div', { class: 'jm' }, `+${list.length - max} more`) : null];
  switch (s.type) {
    case 'prompt': return [h('p', { class: 'big' }, s.turn.title), pictures(e, true), S.data.chapters && !s.turn.folded && h('button', { class: 'more', onclick: () => unfold(s.turn.n, false) }, 'Hide the steps')];
    case 'hooks': return more(s.items, 6, x => line(x.status === 'error' ? '✕' : '✓', x.label.replace(/^Hook ran: /, ''), h('span', {}, x.group && swatch(x.group), x.ms ? dur(x.ms) : ''), x.status === 'error' ? 'bad' : ''));
    case 'context': return more(s.items, 14, x => [line(swatch(groupOf(x)) || '+', x.label, x.size ? '~' + k(x.size) : ''), ...(x.files || []).map(f => h('div', { class: 'jm one', title: f.path }, '📄 ' + fileKind(f), fileLink(f.path)))]);
    case 'request': return e.made ? [bar(e, e.input), madeOf(e, true)] : [h('p', { class: 'jm' }, live ? 'Waiting for Claude' : 'No response recorded')];
    case 'via': { const p = proxyOn(), st = Rig.d.headroom; return p ? [h('p', { class: 'say' }, `The request passes through ${p.name} on its way to Claude.`), rows([['Type', p.kind], ['Hosted on', PLACE[p.where]], ['Address', p.host], ['Tokens removed in total', st && k(st.removed)]]), h('p', { class: 'jm' }, 'From your setup now. Older prompts may have taken another route.')] : []; }
    case 'thinking': return [h('p', { class: 'say' }, plain(s.items.map(x => x.text).join(' ')).slice(0, 420))];
    case 'note': return [h('p', { class: 'say' }, plain(e.text).slice(0, 420))];
    case 'side': return [h('p', { class: 'jm' }, e.detail)];
    case 'chose': return [h('p', { class: 'say' }, 'Claude read the request and asked Claude Code to run a tool. It showed no thinking.')];
    case 'wrote': return [h('p', { class: 'say' }, 'Claude read the request and wrote its reply. It showed no thinking.')];
    case 'working': return [h('p', { class: 'say' }, 'Claude has the request and is working on its answer.')];
    case 'tools': return more(s.items, 8, x => h('div', { class: 'tool' },
      line(x.agent ? '🤖' : x.status === 'error' ? '✕' : x.status === 'running' ? (live ? '◌' : '–') : '✓', x.agent ? x.agent.type : toolName(x.tool || x.label), x.status === 'running' ? (live ? h('span', { class: 'tick num', 'data-since': x.started || x.ts }) : '') : dur(x.ms), x.status === 'error' ? 'bad' : ''),
      x.asked && x.status === 'running' && live ? h('div', { class: 'ask' }, 'Answer the permission question in Claude Code') : x.detail ? h('div', { class: 'jm one', title: x.detail }, x.detail) : null,
      x.files?.length ? h('div', { class: 'jm one' }, '📄 ', x.files.slice(0, 8).flatMap((f, i) => [i ? ', ' : '', fileLink(f.path)]), x.files.length > 8 ? ` +${x.files.length - 8}` : '') : null, x.size ? h('div', { class: 'jm one' }, swatch('results'), `adds ~${k(x.size)} tokens`) : null, pictures(x, true)));
    case 'reply': return [h('p', { class: 'say long' }, plain(e.text).slice(0, 700)), s.end ? h('p', { class: 'fin' }, '🏁 Finished' + (s.turn.durationMs ? ' in ' + dur(s.turn.durationMs) : '')) : null];
    default: return [h('p', { class: 'jm' }, e.detail || '')];
  }
}
const plain = s => (s || '').replace(/\*\*|__|`+|^#+ /gm, '');
const ICONS = { via: '🗜️', fold: '⋯', prompt: '💬', hooks: '🪝', context: '📚', request: '📤', thinking: '🧠', note: '💭', side: '↗', tools: '🔧', reply: '✉️', end: '🏁', chose: '👉', wrote: '✍️', working: '🧠' };
const isOpen = s => (J.flip.has(s.id) ? !J.all : J.all);
function toggle(s) { J.flip.has(s.id) ? J.flip.delete(s.id) : J.flip.add(s.id); render(); }

function buildJourney() {
  const root = $('journey');
  if (root.firstChild) return;
  const orb = h('button', { id: 'orb', 'aria-label': 'Your prompt. Shows tokens and cost so far.' }, h('span', { 'aria-hidden': 'true' }, '💬'));
  root.append(
    h('div', { id: 'view', tabindex: 0, 'aria-label': 'Journey of this prompt' },
      h('div', { id: 'world' },
        h('div', { id: 'lanes' }),
        document.createElementNS('http://www.w3.org/2000/svg', 'svg'), h('div', { id: 'cards' }), orb)),
    h('button', { id: 'recenter', hidden: true, onclick: () => { J.camera = true; wake(); } }, '◎ Follow the prompt'),
    h('div', { id: 'dock' }), h('div', { id: 'tip', role: 'tooltip', hidden: true }));
  laneHeads();
  const svg = root.querySelector('svg');
  svg.setAttribute('aria-hidden', 'true');
  for (const id of ['track', 'glow', 'trail']) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.id = id; svg.append(p); }
  const view = $('view'), free = () => { J.camera = false; J.free = true; $('recenter').hidden = false; };
  view.addEventListener('wheel', free, { passive: true });
  view.addEventListener('touchmove', free, { passive: true });
  view.addEventListener('pointerdown', e => { if (e.target === view && (e.offsetX > view.clientWidth || e.offsetY > view.clientHeight)) free(); });
  view.addEventListener('keydown', e => { if (/^(Arrow|Page|Home|End)/.test(e.key)) free(); });
  view.addEventListener('scroll', () => J.hover && placeTip());
  const over = (el, get) => {
    el.addEventListener('pointerenter', () => { J.hover = { el, get }; placeTip(); });
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('focus', () => { if (el.matches(':focus-visible')) { J.hover = { el, get }; placeTip(); } });
    el.addEventListener('blur', hideTip);
  };
  J.over = over;
  over(orb, () => J.list[J.at]);
  orb.onclick = () => { const s = J.list[J.at]; if (s) s.type === 'fold' ? unfold(s.turn.n, true) : toggle(s); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { hideTip(); if (J.view === 'journey' && (S.sel || S.stage)) { S.sel = S.stage = null; render(); } } });
  new ResizeObserver(() => { if (J.view !== 'journey' || !J.list.length) return; const docked = J.L === J.len[J.at]; layout(); if (docked) J.L = J.len[J.at]; wake(); }).observe(view);
  setInterval(() => { for (const el of document.querySelectorAll('.tick')) el.textContent = ' ' + dur(Math.max(0, Math.round((Date.now() - el.dataset.since) / 1000) * 1000)); }, 500);
}
// The proxy step carries the same request as the step before it, so it goes by its own id.
const picked = s => (s.type === 'via' ? s.id === S.sel : s.items.some(e => e.id === S.sel));
const choose = (s, id = s.type === 'via' ? s.id : s.items[0].id) => { S.sel = id; S.stage = null; render(); };
function hideTip() { J.hover = null; if ($('tip')) $('tip').hidden = true; }
function placeTip() {
  const s = J.hover?.get(), tip = $('tip');
  if (!s || !J.hover.el.isConnected) return hideTip();
  const about = s.est ? '~' : '', u = s.items[0].usage;
  tip.replaceChildren(
    h('div', { class: 'tt' }, h('div', {}, h('b', {}, about + nf(s.ctx)), h('small', {}, 'tokens in the conversation')), h('div', {}, h('b', {}, about + money(s.total)), h('small', {}, M.mode === 'plan' ? 'of your subscription, so far' : 'spent on this prompt so far'))),
    rows([['Prompt', S.data.chapters ? `${s.turn.n} of ${S.data.chapters.length}` : null], ['Session up to here', S.data.chapters ? about + money(s.before + s.total) : null], ['This stop', s.cost ? about + money(s.cost) : ['thinking', 'note', 'reply'].includes(s.type) ? 'included in the request' : 'sent with the next request'], ['Written by Claude so far', nf(s.written) + ' tokens'],
      ['Small background calls', extra(s.total) == null ? null : `about ${money(extra(s.total))} more`],
      ...(u ? [['Read from cache', nf(u.cached)], ['New tokens', nf(u.fresh + u.saved)], ['Written in this reply', nf(u.output)]] : [])]),
    h('p', { class: 'soft' }, (s.unpriced ? 'Some of this used a model whose price isn’t known. ' : '') + (s.est ? '~ is an estimate until Claude responds.' : 'Counted by Claude.') + (extra(s.total) == null ? '' : ` Background calls are a very rough guess: ${(100 * M.rates.background).toFixed(1)}%, the average gap between your logs and Claude Code’s own totals.`)));
  tip.hidden = false;
  const r = J.hover.el.getBoundingClientRect(), w = tip.offsetWidth, ht = tip.offsetHeight;
  // Beside the marker, on the side away from its stop. Below it if there is no room.
  const orb = J.hover.el.id === 'orb', left = r.left - w - 16, right = r.right + 14;
  const x = orb ? (left > 8 ? left : r.left) : (right + w < innerWidth ? right : left), below = orb && left <= 8;
  const cardEnd = below ? J.els.get(s.id).el.getBoundingClientRect().bottom + 10 : r.top - 10;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + 'px';
  tip.style.top = Math.max(8, Math.min(innerHeight - ht - 8, cardEnd)) + 'px';
}

function renderJourney(d, t) {
  buildJourney();
  if (Rig.d && !Rig.busy) { Rig.busy = true; useRig(); Rig.busy = false; }
  if (!t) { J.list = []; J.id = ''; $('cards').replaceChildren(h('p', { class: 'empty' }, 'No prompts in this session yet. Send one and it will start its journey here.')); $('orb').hidden = true; for (const p of ['track', 'glow', 'trail']) $(p).setAttribute('d', ''); $('dock').replaceChildren(); J.els.clear(); Space.sync(); return; }
  const live = t.status === 'open' && d.active, id = `${S.session}|${S.agent}|${d.chapters ? 'whole' : t.id}`, fresh = id !== J.id;
  const docked = !fresh && Math.abs(J.L - (J.len[J.at] || 0)) < 1, atEnd = J.target >= J.list.length - 1;
  const was = [J.list[J.at], J.list[J.target]];
  let base = 0;
  J.list = d.chapters ? d.chapters.flatMap(c => { const l = stops(c, live && c.id === t.id); for (const s of l) s.before = base; base += c.total; return l; }) : stops(t, live);
  J.live = live; $('world').classList.toggle('whole', !!d.chapters);
  if (fresh) { pause(); J.flip.clear(); J.id = id; J.els.clear(); $('cards').replaceChildren(); hideTip(); J.camera = true; J.free = false; $('recenter').hidden = true; $('orb').hidden = false; }
  const now = J.list.length - 1, keep = new Set();
  J.list.forEach((s, i) => {
    keep.add(s.id);
    let c = J.els.get(s.id);
    if (!c) {
      const el = h('div', { class: `stop l-${s.lane} s-${s.type}` }), head = h('button', { class: 'sh', 'data-key': 'stop-' + s.id }), inner = h('div', { class: 'sb' }), dot = h('span', { class: `dot2 l-${s.lane}`, 'aria-hidden': 'true' }, ICONS[s.type]);
      c = { el, dot, head, inner, s, sig: '' };
      el.append(head, inner);
      head.onclick = () => { hideTip(); c.s.type === 'fold' ? unfold(c.s.turn.n, true) : toggle(c.s); };
      J.over(head, () => c.s);
      J.els.set(s.id, c); $('cards').append(dot, el);
    }
    c.s = s;
    const busy = live && (i === now || (s.type === 'tools' && s.items[0].status === 'running')), sig = JSON.stringify([s.items.map(e => [e.status, e.text?.length, e.ms, e.usage, e.asked, e.agent, e.label, e.files?.length]), busy, isOpen(s), M.cur, M.mode, M.plan, M.own, M.rates.month, !!s.end, s.items.flatMap(e => (e.files || []).map(f => d.onDisk[f.path])), s.turn.durationMs, s.turn.folded, !!d.chapters, s.type === 'fold' && s.cost]);
    if (sig !== c.sig) { c.sig = sig; fillStop(c, s, live); }
    c.el.classList.toggle('busy', busy);
    c.el.classList.toggle('sel', picked(s));
  });
  for (const [k2, c] of J.els) if (!keep.has(k2)) { c.el.remove(); c.dot.remove(); J.els.delete(k2); }
  layout();
  if (fresh && J.fromStart) { J.at = J.L = 0; J.target = now; J.jump = true; }
  else if (fresh) {
    // A brand new prompt starts at the top. Opening one part-way through joins it near the end.
    J.at = J.target = live ? (Date.now() - t.start < 15000 ? 0 : Math.max(0, now - 2)) : now;
    J.L = J.len[J.at]; J.target = now; J.jump = true;
  } else {
    // Boxes may have appeared or been tucked away above the marker, so find its place again.
    const find = (s, i) => { const same = J.list.findIndex(x => x.id === s?.id); if (same >= 0) return same; const mine = J.list.findLastIndex(x => x.turn.n === s?.turn.n); return mine >= 0 && J.list[mine].turn.folded ? mine : Math.min(i, now); };
    J.at = find(was[0], J.at); J.target = find(was[1], J.target);
    if (docked) J.L = J.len[J.at];
    if (!J.timer && atEnd) J.target = now;
  }
  J.fromStart = false;
  renderDock(d, t);
  wake(); Space.sync();
}

function fillStop(c, s, live) {
  const open_ = s.type !== 'fold' && isOpen(s);
  c.head.setAttribute('aria-expanded', open_);
  c.head.replaceChildren(h('b', {}, s.lane === 'request' || s.lane === 'hooks' ? null : swatch({ you: s.type === 'prompt' ? 'prompts' : 'claude', context: 'context', tools: 'results', claude: 'claude' }[s.lane]), title(s), s.type === 'tools' && toolWhat(s.items[0]) ? h('small', { title: s.items[0].detail || '' }, toolWhat(s.items[0])) : null), h('span', { class: 'jx num' }, aside(s)), h('span', { class: 'chev', 'aria-hidden': 'true' }, open_ ? '▾' : '▸'));
  c.inner.hidden = !open_;
  c.inner.replaceChildren(...(open_ ? [...body(s, live).flat(4).filter(Boolean), h('button', { class: 'more', onclick: () => choose(s) }, 'Full details →')] : []));
  c.el.classList.toggle('open', open_);
}
function layout() {
  // Fit all the columns when there is room. On small screens the camera moves sideways instead.
  LANE_W = Math.max(LANES.length > 6 ? 198 : 222, Math.min(290, Math.floor(($('view').clientWidth - PAD - 4) / LANES.length))); CARD_W = LANE_W - 46;
  const place = (el, from, n) => { el.style.left = PAD + from * LANE_W + 26 + 'px'; el.style.width = (n - 1) * LANE_W + CARD_W + 'px'; }, full = PAD + LANES.length * LANE_W;
  place(document.querySelector('.b-code'), 1, 4); place(document.querySelector('.b-ai'), LANES.length - 1, 1); if (document.querySelector('.b-proxy')) place(document.querySelector('.b-proxy'), 5, 1);
  document.querySelectorAll('.youbox, .lane').forEach((el, i) => place(el, i, 1));
  let y = Math.max(TOP, $('lanes').offsetHeight + 24), d = '', prev = null;
  const seg = [];
  for (const s of J.list) {
    const c = J.els.get(s.id), x = PAD + LANES.findIndex(l => l[0] === s.lane) * LANE_W;
    c.x = x; c.y = y;
    c.el.style.left = x + 26 + 'px'; c.el.style.top = y + 'px'; c.el.style.width = (s.type === 'prompt' && S.data.chapters ? CARD_W + 2 * LANE_W : isOpen(s) ? OPEN_W : CARD_W) + 'px';
    if (isOpen(s) && x + 26 + OPEN_W > full - 6) { c.el.style.left = Math.max(x + 26 - (x + 32 + OPEN_W - full), PAD) + 'px'; c.under = true; } else c.under = false;
    c.dot.style.left = x + 'px'; c.dot.style.top = y + 19 + 'px';
  }
  // Measure once for all cards, then place them.
  for (const s of J.list) J.els.get(s.id).ht = J.els.get(s.id).el.offsetHeight;
  for (const s of J.list) {
    const c = J.els.get(s.id);
    c.y = y; c.el.style.top = y + (c.under ? 40 : 0) + 'px'; c.dot.style.top = y + 19 + 'px';
    const py = y + 19;
    if (!prev) seg.push(`M ${c.x} ${py}`);
    else {
      const from = prev.y + Math.max(20, prev.ht), mid = (from + py) / 2;
      seg.push(prev.x === c.x ? `L ${c.x} ${py}` : `L ${prev.x} ${from - 6} C ${prev.x} ${mid + 14}, ${c.x} ${mid - 14}, ${c.x} ${py}`);
    }
    if (c.under) c.ht += 40;
    prev = c; y += c.ht + (!s.turn.folded ? GAP : s.type === 'prompt' || s.type === 'fold' ? 12 : 26);
  }
  const track = $('track');
  J.len = [];
  // Measure each piece by itself: re-measuring the whole line for every box is slow in a long session.
  let sum = 0, from = '';
  for (const s of seg) { track.setAttribute('d', from + s); sum += from ? track.getTotalLength() : 0; J.len.push(sum); d += ' ' + s; const n = s.match(/-?[\d.]+/g); from = `M ${n.at(-2)} ${n.at(-1)} `; }
  track.setAttribute('d', d);
  J.d = d;
  for (const id of ['glow', 'trail']) $(id).setAttribute('d', d);
  const w = PAD + LANES.length * LANE_W, ht = y + 260, svg = track.ownerSVGElement;
  svg.setAttribute('width', w); svg.setAttribute('height', ht);
  $('world').style.width = w + 'px'; $('world').style.height = ht + 'px';
}

function wake() { Space.wake(); if (!J.raf) { J.last = 0; J.raf = requestAnimationFrame(frame); } }
function frame(now) {
  J.raf = 0;
  if (J.view !== 'journey' || !J.list.length) return;
  const dt = Math.min(0.05, J.last ? (now - J.last) / 1000 : 0.016); J.last = now;
  const goal = J.len[J.target] || 0, gap = goal - J.L;
  if (calm.matches) J.L = goal;
  else if (gap > 0 && J.speed < 1 && !J.hurry) {
    // Slowed down: a steady pace, however far ahead the session is.
    let i = 0; while (i < J.len.length - 2 && J.len[i + 1] <= J.L) i++;
    const next = J.list[i + 1], things = next?.type === 'context' ? Math.min(4, next.items.reduce((a, e) => a + Math.max(1, e.files?.length || 0), 0)) : 1;
    J.L = Math.min(goal, J.L + ((J.len[i + 1] - J.len[i]) || 300) / (1.5 / J.speed * things) * dt);
  } else if (gap) { const step = Math.max(300 * J.speed, Math.abs(gap) * 1.7) * dt; J.L = Math.abs(gap) <= step ? goal : J.L + Math.sign(gap) * step; }
  if (J.L === goal) { J.hurry = false; if (gap) caughtUp(); }
  let at = 0;
  for (let i = 0; i < J.len.length; i++) if (J.len[i] <= J.L + 0.5) at = i;
  const total = J.len.at(-1) || 1, track = $('track'), p = track.getPointAtLength(J.L);
  for (const id of ['glow', 'trail']) $(id).style.strokeDasharray = `${J.L} ${total + 10}`;
  $('orb').style.transform = `translate(${p.x}px, ${p.y}px)`;
  J.list.forEach((s, i) => { const c = J.els.get(s.id), lit = J.len[i] <= J.L + 60; if (c.lit !== lit) { c.lit = lit; c.el.classList.toggle('off', !lit); c.dot.classList.toggle('off', !lit); } if (c.here !== (i === at)) { c.here = i === at; c.el.classList.toggle('here', i === at); } });
  if (at !== J.at) { J.at = at; renderDock(S.data, S.data.turn); }
  $('orb').classList.toggle('wait', J.live && at === J.list.length - 1 && !gap);
  if (J.hover) placeTip();

  // Camera: keep the prompt a little above the middle, moving gently.
  const v = $('view');
  let moving = false;
  if (J.camera) {
    const card2 = J.els.get(J.list[at].id), room = v.clientWidth;
    const tx = Math.max(0, Math.min(v.scrollWidth - room, p.x + CARD_W / 2 - room / 2)), ty = Math.max(0, p.y - v.clientHeight * 0.36 + Math.max(0, Math.min(card2.ht, v.clientHeight * 0.6) - v.clientHeight * 0.42));
    J.cx ??= v.scrollLeft; J.cy ??= v.scrollTop;
    const ease = J.jump || calm.matches ? 1 : 1 - Math.exp(-4.5 * dt);
    J.cx += (tx - J.cx) * ease; J.cy += (ty - J.cy) * ease; J.jump = false;
    v.scrollLeft = J.cx; v.scrollTop = J.cy;
    moving = Math.abs(tx - J.cx) > 0.5 || Math.abs(ty - J.cy) > 0.5;
    $('recenter').hidden = true;
  } else { J.cx = J.cy = undefined; }
  if (J.L !== goal || moving) J.raf = requestAnimationFrame(frame);
}

function pause() { clearInterval(J.timer); J.timer = null; }
// Slowed down, the journey can fall behind a live session. It finishes one prompt before starting the next.
const behind = () => J.view === 'journey' && J.speed < 1 && !calm.matches && J.L < (J.len.at(-1) || 0) - 0.5;
const slowly = () => S.follow && J.speed < 1 && !S.agent && !S.whole && J.view === 'journey' && !calm.matches && !!S.data?.turn && J.id.startsWith(S.session + '|');
function caughtUp() {
  if (!S.follow || J.speed >= 1) return;
  clearTimeout(J.rest);
  J.rest = setTimeout(() => { if (!S.follow || behind()) return; if (S.next && S.next !== S.session) { const id = S.next; S.next = ''; open(id); } else if (S.data?.turns?.length > S.turn) refresh(); }, 1500);
}
function catchUp() { J.hurry = true; J.camera = true; J.target = J.list.length - 1; if (S.next && S.next !== S.session) { const id = S.next; S.next = ''; return open(id); } if (S.data.turns.length > S.turn && S.follow && !S.whole) { S.newest = true; refresh(); } wake(); renderDock(S.data, S.data.turn); }
const SPEEDS = [0.25, 0.5, 1, 2, 4], speedName = v => ({ 0.25: '¼×', 0.5: '½×' }[v] || v + '×');
function setSpeed(v) { J.speed = v; store.set('speed', v); $('speed').value = v; if (J.timer) { clearInterval(J.timer); keepGoing(); } if (S.data?.turn && J.list.length) renderDock(S.data, S.data.turn); if (!behind()) caughtUp(); wake(); }
// With auto, the journey is moving by itself rather than being sent somewhere.
function travel(i, auto) { J.hurry = !auto; J.target = Math.max(0, Math.min(J.list.length - 1, i)); J.camera = true; renderDock(S.data, S.data.turn); wake(); }
function replayJourney() {
  if (J.timer) { pause(); return renderDock(S.data, S.data.turn); }
  if (J.at >= J.list.length - 1) { J.at = J.target = 0; J.L = 0; J.jump = true; }
  J.camera = true;
  const go = () => { if (J.target >= J.list.length - 1) { if (J.L === J.len[J.target]) nextPrompt(); } else if (J.L === J.len[J.target]) travel(J.target + 1, true); };
  J.go = go; keepGoing();
  renderDock(S.data, S.data.turn); wake();
}
// At the end of a prompt, a replay carries on with the next one.
async function nextPrompt() {
  pause();
  if (S.replay && !S.data.chapters && !S.agent && S.turn < S.data.turns.length) { await open(S.session, { turn: S.turn + 1 }); fromTop(); } else renderDock(S.data, S.data.turn);
}
function keepGoing() { J.timer = setInterval(J.go, J.speed < 1 ? 200 : 1500 / J.speed); }
function fromTop() { if (!S.replay || !J.list.length) return; J.at = J.target = 0; J.L = 0; J.jump = true; replayJourney(); }
async function startReplay(id) {
  $('picker').close(); pause(); setFollow(false); S.replay = true;
  if (J.view === 'map') setView('journey');
  await open(id, { turn: 1 });
  if (!S.data?.turn) return;
  if (J.view === 'journey') fromTop(); else if (!S.timer) play();
}
function renderDock(d, t) {
  const s = J.list[J.at] || J.list.at(-1), focus = document.activeElement?.dataset?.key, about = s.est ? '~' : '', n = J.list.length;
  const b = (key, label, text, fn, off) => h('button', { 'data-key': key, 'aria-label': label, title: label, disabled: off, onclick: fn }, text);
  const whole = d.chapters, cur = whole ? s.turn : t, jump = n => { pause(); travel(J.list.findIndex(x => x.turn.n === n)); };
  const turnTo = i => {
    if (whole) return jump(i); setFollow(false); open(S.session, { agent: S.agent, turn: i }); };
  $('dock').replaceChildren(
    h('div', { class: 'dg' }, d.agent ? b('jback', 'Back to the main conversation', '← Main', () => open(S.session, S.back || {})) : null,
      b('jprev', 'Previous prompt', '«', () => turnTo(cur.n - 1), cur.n <= 1), h('span', { class: 'num' }, `Prompt ${cur.n} of ${d.turns.length}`), b('jnext', 'Next prompt', '»', () => turnTo(cur.n + 1), cur.n >= d.turns.length),
      whole ? b('jfold', cur.folded ? 'Show every step of this prompt' : 'Tuck this prompt’s steps away', cur.folded ? 'Show steps' : 'Hide steps', () => unfold(cur.n, cur.folded)) : null),
    S.replay ? h('div', { class: 'dg' }, b('jp', 'Previous stop', '‹', () => { pause(); travel(J.target - 1); }, J.target <= 0), b('jplay', J.timer ? 'Pause' : 'Play', J.timer ? '⏸ Pause' : '▶ Play', replayJourney), b('jn', 'Next stop', '›', () => { pause(); travel(J.target + 1); }, J.target >= n - 1)) : '',
    h('div', { class: 'dg' }, b('jslow', 'Slower', '−', () => setSpeed(SPEEDS[SPEEDS.indexOf(J.speed) - 1]), J.speed === SPEEDS[0]), h('span', { class: 'num', title: J.speed < 1 ? `About ${1.5 / J.speed} seconds for each step` : J.speed === 1 ? 'Keeps up with the session' : '' }, `Speed ${speedName(J.speed)}`), b('jfast', 'Faster', '+', () => setSpeed(SPEEDS[SPEEDS.indexOf(J.speed) + 1]), J.speed === SPEEDS.at(-1)),
      S.follow && behind() ? [h('span', { class: 'soft num' }, plural(Math.max(1, J.list.length - 1 - J.at), 'step') + ' behind'), b('jnow', 'Catch up with the session', 'Catch up', catchUp)] : null),
    !shown('costs') ? '' : h('div', { class: 'dg meter', title: costNote() },
      h('span', {}, h('b', { class: 'num' }, about + k(s.ctx)), ' tokens'), h('span', {}, h('b', { class: 'num' }, about + money(s.total)), ' this prompt', extra(s.total) == null ? null : h('small', { class: 'soft' }, ` + ~${money(extra(s.total))} background`)), h('span', { class: 'soft' }, h('span', { class: 'num' }, money(d.sessionCost)), d.agent ? ' this subagent' : ' session')));
  if (shown('key')) $('dock').append(h('div', { class: 'keys' }, h('span', {}, 'Colours:'), PARTS.map(([p, n]) => h('span', {}, swatch(p), n))));
  if (focus) $('dock').querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}

function costNote() {
  return M.mode === 'plan' ? `Your monthly fee shared out by use. This computer’s logs show ${fmt((M.rates.month || 0) * M.rates[M.cur], 2)} of use at API prices since ${M.rates.first || 'recently'} (up to 30 days). Each prompt gets its share of the fee, so figures shift as you use Claude more.`
    : `What the tokens would cost at Anthropic’s API prices, checked ${M.rates.prices || ''}. With a subscription this is not your bill.`;
}
function priceControls() {
  const plan = M.mode === 'plan';
  $('plan').parentNode.hidden = !plan; $('own').parentNode.hidden = !plan || M.plan !== 'own'; $('costnote').textContent = costNote(); $('mode').value = M.mode; $('plan').value = M.plan; $('own').value = M.own || '';
  $('plan').title = 'US list prices before tax, converted to your currency. Choose “My own price” to enter what you actually pay.'; $('mode').title = costNote();
}
// Choices that don't apply to the chosen layout stay in place, greyed out, with the reason.
function layoutButtons() {
  const flat = J.view !== 'journey', road = store.get('path3', '') === 'line';
  $('ps').setAttribute('aria-pressed', !road); $('pl').setAttribute('aria-pressed', road); $('texts').value = store.get('text3', 'now'); $('speed').value = J.speed;
  for (const [id, on] of [['vj', !flat], ['vm', J.view === 'map'], ['vd', J.view === 'details'], ['v2', !J.space], ['v3', J.space]]) $(id).setAttribute('aria-pressed', !!on);
  for (const [row, why] of [['dimrow', flat && 'Journey only'], ['scope', flat && 'Journey only'], ['openrow', flat ? 'Journey only' : J.space && '2D only'], ['pathrow', flat ? 'Journey only' : !J.space && '3D only'], ['textrow', flat ? 'Journey only' : !J.space && '3D only']]) {
    $(row).classList.toggle('na', !!why); $(row).querySelector('small').textContent = why || '';
    for (const x of $(row).querySelectorAll('button, input, select')) x.disabled = !!why;
  }
}
function setDim(d3) { J.space = d3; store.set('dim', d3 ? '3d' : '2d'); setView('journey'); }
function setView(v) {
  const moved = J.view === 'map';
  if (v === '3d') { v = 'journey'; J.space = true; store.set('dim', '3d'); }
  store.set('view', v); J.view = v; document.body.dataset.view = v; hideTip();
  layoutButtons();
  if (v !== 'map' && Date.now() - Rig.at > 60000) loadRig().catch(() => {});
  if (v === 'map') { document.body.classList.remove('drawer'); S.sel = S.stage = null; return Atlas.show(); }
  if (S.data) { J.id = ''; if (S.whole || moved) refresh(); else render(true); }
}
function setWhole(on) {
  // Going back to one prompt keeps you on the prompt the marker was at.
  if (!on && S.data?.chapters) { S.turn = J.list[J.at]?.turn.n || S.turn; if (S.turn !== S.data.turns.length) setFollow(false); }
  S.whole = on; store.set('whole', on ? 'yes' : ''); $('one').setAttribute('aria-pressed', !on); $('all').setAttribute('aria-pressed', on);
  if (S.data) { pause(); S.sel = S.stage = null; refresh(); }
}
$('one').onclick = () => setWhole(false);
$('all').onclick = () => setWhole(true);
$('vj').onclick = () => setView('journey');
$('vm').onclick = () => { pause(); setView('map'); };
$('v2').onclick = () => setDim(false);
$('v3').onclick = () => setDim(true);
$('ps').onclick = () => Space.setLine(false);
$('pl').onclick = () => Space.setLine(true);
$('texts').onchange = e => Space.setText(e.target.value);
$('speed').onchange = e => setSpeed(Number(e.target.value));
$('vd').onclick = () => { pause(); setView('details'); };
$('currency').value = M.cur;
$('currency').onchange = e => { M.cur = e.target.value; store.set('currency', M.cur); if (S.data) render(); };
const saved = () => { priceControls(); if (S.data) render(); };
$('mode').onchange = e => { M.mode = e.target.value; store.set('mode', M.mode); saved(); };
$('plan').onchange = e => { M.plan = e.target.value; store.set('plan', M.plan); saved(); };
$('own').oninput = e => { M.own = Math.max(0, Number(e.target.value) || 0); store.set('own', M.own); if (S.data) render(); };
$('theme').value = store.get('theme', 'auto');
for (const c of document.querySelectorAll('[data-show]')) {
  c.checked = shown(c.dataset.show);
  c.onchange = () => { store.set('show-' + c.dataset.show, c.checked ? 'yes' : 'no'); showLimits(true); if (S.data) render(); };
}
$('openall').checked = J.all;
$('openall').onchange = e => { J.all = e.target.checked; J.flip.clear(); store.set('expand', J.all ? 'yes' : ''); if (S.data) render(); };
$('setb').onclick = () => { priceControls(); $('settings').showModal(); };
$('reset').onclick = () => { try { for (const k of ['theme', 'view', 'dim', 'path3', 'text3', 'speed', 'whole', 'currency', 'mode', 'plan', 'own', 'expand', 'show-limits', 'show-costs', 'show-background', 'show-key', 'hidden']) localStorage.removeItem(k); } catch { /* private mode */ } location.reload(); };
// Choosing a session to replay.
function listSessions() {
  const q = $('find').value.trim().toLowerCase(), list = S.sessions.filter(s => s.turns !== 0 && `${s.title} ${s.folder}`.toLowerCase().includes(q));
  $('found').replaceChildren(...(list.length ? list.map(s => h('button', { class: 'turn', onclick: () => startReplay(s.id) }, h('b', {}, s.title || 'Untitled session'), h('small', {}, `${s.folder} · ${new Date(s.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`))) : [h('p', { class: 'soft' }, 'No sessions match.')]));
}
$('find').oninput = listSessions;
$('replayb').onclick = async () => { pause(); $('find').value = ''; $('picker').showModal(); listSessions(); await loadSessions().catch(() => {}); if (S.data) render(); };
for (const [x, d] of [['setx', 'settings'], ['pickx', 'picker']]) { $(x).onclick = () => $(d).close(); $(d).onclick = e => { if (e.target === $(d)) $(d).close(); }; }
const paint = () => { const t = $('theme').value; t === 'auto' ? delete document.documentElement.dataset.theme : document.documentElement.dataset.theme = t; Space.theme(); };
$('theme').onchange = () => { store.set('theme', $('theme').value); paint(); };
paint(); priceControls();
setWhole(store.get('whole', '') === 'yes');
J.space = store.get('dim', '') === '3d';
addEventListener('DOMContentLoaded', () => {      // once every script has loaded
setView(['details', '3d', 'map'].includes(J.view) ? J.view : 'journey');
start();
});
const loadRates = () => get('/api/rates').then(r => { M.rates = r; $('currency').title = `Exchange rates: European Central Bank, ${r.date}`; priceControls(); if (S.data) render(); if (r.month == null) setTimeout(loadRates, 3000); }).catch(() => {});
loadRates(); setInterval(loadRates, 120e3);
