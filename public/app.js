'use strict';
const $ = id => document.getElementById(id);
// All log text goes in as plain text, never as HTML.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el[k] = v;
    else if (k === 'width') el.style.width = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
const STAGES = [
  ['prompt', '💬', 'Prompt', 'You press Enter and Claude Code receives your message. Claude itself hasn’t seen it yet.'],
  ['hooks', '🪝', 'Hooks', 'Scripts from your settings run at fixed points. A prompt hook can add information or stop the prompt. Slash commands are expanded here too.'],
  ['context', '📚', 'Context', 'Claude Code gathers what Claude needs to know: memory, instructions, and lists of skills and tools. Most of this happens on the first turn, and later turns add only what changed.'],
  ['request', '📤', 'Request', 'Everything goes to Claude: the system prompt, tool definitions and the whole conversation so far. Claude keeps nothing between requests, so it is all sent each time. Caching makes the repeated part cheaper.'],
  ['think', '🧠', 'Thinking', 'Claude works out what to do. It then either replies or asks for a tool. The text shown here is a summary.'],
  ['tools', '🔧', 'Tools', 'Claude can’t open files itself. It asks Claude Code to run a tool, which checks permission, runs it and collects the result. That result goes back in a new request, so this part repeats.'],
  ['reply', '✉️', 'Reply', 'When Claude needs no more tools, it writes its answer. It may also send short updates along the way.'],
  ['done', '🏁', 'Done', 'The turn ends and control returns to you. Your next prompt starts again, with this whole exchange included.'],
];
const ICON = Object.fromEntries(STAGES.map(s => [s[0], s[1]]));
const PARTS = [['system', 'System prompt'], ['tools', 'Tool definitions'], ['context', 'Added context'], ['prompts', 'Prompts'], ['results', 'Files and tool results'], ['claude', 'Claude’s earlier output']];
const GROUP = Object.fromEntries(PARTS);
const swatch = g => (GROUP[g] ? h('i', { class: 'key k-' + g, title: 'Counts as: ' + GROUP[g], role: 'img', 'aria-label': GROUP[g] }) : null);
// Which group an event's text joins once it is part of the conversation.
const groupOf = e => e.group || (['thinking', 'note', 'reply'].includes(e.kind) ? 'claude' : e.kind === 'tool' ? 'results' : e.kind === 'prompt' ? 'prompts' : e.stage === 'context' ? 'context' : '');
const HOW = { read: 'read', edited: 'edited', written: 'written', searched: 'searched', loaded: 'loaded', guessed: 'in a command' };
const WHY = { session_start: 'at session start', nested_traversal: 'Claude worked in its folder', path_glob_match: 'a rule matched a file', include: 'included by another file', compact: 'reloaded after compaction' };

const KIND = { User: 'Global · ', Project: 'Project · ', Local: 'Local · ', Managed: 'Managed · ', AutoMem: 'Memory · ' };
const fileKind = f => KIND[f.kind] || '';
const S = { replay: false, hooks: null, whole: false, shut: new Set(), session: '', agent: '', turn: 0, data: null, sel: null, stage: null, follow: true, step: -1, timer: null, known: new Set(), es: null, sessions: [], asked: 0 };

const nf = n => (n ?? 0).toLocaleString('en');
const k = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(n < 10000 ? 1 : 0) + 'k' : String(n ?? 0));
const dur = v => (v == null ? '' : v < 1000 ? `${Math.round(v)} ms` : v < 60000 ? `${(v / 1000).toFixed(1)} s` : `${Math.floor(v / 60000)}m ${Math.round(v % 60000 / 1000)}s`);
const clock = t => (t ? new Date(t).toLocaleTimeString() : '');
const base = p => p.split(/[\\/]/).filter(Boolean).pop() || p;
const plural = (n, w) => `${nf(n)} ${w}${n === 1 ? '' : 's'}`;
const get = async u => { const r = await fetch(u); const j = await r.json(); if (!r.ok) throw Error(j.error); return j; };

async function loadSessions() {
  S.sessions = await get('/api/sessions');
  if ($('picker').open) listSessions();
}
async function open(id, { agent = '', turn = 0 } = {}) {
  stop();
  const moved = id !== S.session;
  if (moved) { S.hooks = null; S.shut = new Set(); }
  S.next = '';
  Object.assign(S, { session: id, agent, turn, sel: null, stage: null, step: -1, known: new Set() });
  if (moved) listen();
  await refresh();
}
async function refresh() {
  const mine = ++S.asked;
  const whole = inWhole();
  // Slowed down, stay on this prompt until its journey is finished, then go on to the next one.
  const slow = slowly() && !S.newest, was = S.turn; S.newest = false;
  const q = new URLSearchParams({ session: S.session, turn: slow && (behind() || S.data.turns.length > was) ? was + (behind() ? 0 : 1) : whole || (S.follow && !S.agent) ? 0 : S.turn });
  if (whole) { q.set('whole', 1); q.set('shut', [...S.shut].join()); }
  if (S.agent) q.set('agent', S.agent);
  if (J.view === 'map' && S.data) return;
  try {
    const d = await get('/api/view?' + q);
    if (mine !== S.asked) return;         // a newer request has replaced this one
    const newTurn = S.data?.turn?.id !== d.turn?.id;
    if (newTurn) { stop(); S.known = new Set(); S.step = -1; S.sel = null; }
    if (newTurn && slow && d.turn?.n > was) J.fromStart = true;
    S.data = d; S.turn = d.turn?.n || 0;
    render(newTurn);
  } catch (e) { if (mine === S.asked) $('now').replaceChildren(h('span', { class: 'bad' }, e.message === 'Failed to fetch' ? 'The dashboard server isn’t running' : e.message)); }
}
const inWhole = () => S.whole && J.view === 'journey';
// The turn an event belongs to. In the whole-session view it may not be the newest one.
const turnWith = id => S.data.chapters?.find(t => t.events.some(e => e.id === id)) || S.data.turn;
function listen() {
  S.es?.close();
  S.es = new EventSource('/api/stream?session=' + encodeURIComponent(S.session));
  let wait = 0, first = true;
  S.es.onopen = () => { if (!first) refresh(); first = false; };
  S.es.addEventListener('change', () => { showLimits(); clearTimeout(wait); wait = setTimeout(refresh, inWhole() ? 500 : 60); });
  S.es.addEventListener('newest', async e => {
    const { id } = JSON.parse(e.data);
    if (id && Date.now() - Rig.at > 15000 && !Rig.d?.running.some(r => r.id === id)) loadRig(true).catch(() => {});      // a terminal opened since the last look
    await loadSessions();
    if (S.follow && id && id !== S.session && !S.pin) { if (slowly() && behind()) S.next = id; else open(id); }
  });
  S.es.onerror = () => $('now').replaceChildren(h('span', { class: 'bad' }, 'Lost connection. Trying again…'));
}

const visible = () => { const ev = S.data?.turn?.events || []; return S.step < 0 ? ev : ev.slice(0, S.step + 1); };
function setFollow(on) { S.follow = on; if (on) S.replay = false; $('follow').hidden = on; }
function stop() { clearInterval(S.timer); S.timer = null; }
function goto(i) {
  const n = S.data.turn.events.length;
  S.step = Math.max(0, Math.min(n - 1, i)); S.stage = null; S.sel = S.data.turn.events[S.step].id;
  if (S.step === n - 1) stop();
  render(); document.querySelector('.ev.sel')?.scrollIntoView({ block: 'nearest' });
}
function play() {
  if (S.timer) { stop(); return render(); }
  setFollow(false);
  if (S.step < 0 || S.step >= S.data.turn.events.length - 1) goto(0);
  S.timer = setInterval(() => goto(S.step + 1), 900);
  render();
}

function render(jump) {
  if (J.view === 'map') return;
  const d = S.data, t = d.turn, box = $('flow'), wasEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const active = document.activeElement?.dataset?.key;
  document.body.classList.toggle('drawer', !!(t && (S.sel || S.stage)));
  renderTop(d, t);
  const folder = (d.cwd || d.project).split(/[\\/]/).pop();
  $('badge').textContent = S.replay ? 'Replay' : S.follow ? 'Live' : 'Looking back'; $('badge').className = S.follow ? 'live' : '';
  $('sname').textContent = `${d.title || 'Untitled session'} · ${folder}`; $('sname').title = $('sname').textContent;
  if (J.view === 'journey') { renderJourney(d, t); if (t) renderSide(d, t); return; }
  renderTurns(d);
  if (!t) { for (const x of ['pipe', 'player', 'rounds', 'side']) $(x).replaceChildren(); $('rounds').append(h('p', { class: 'soft' }, 'No prompts in this session yet. Send one and it will appear here.')); return; }
  renderPipe(t); renderPlayer(t); renderRounds(t); renderSide(d, t);
  if (active) document.querySelector(`[data-key="${CSS.escape(active)}"]`)?.focus({ preventScroll: true });
  const live = t.status === 'open' && d.active;
  if (jump) box.scrollTop = live ? box.scrollHeight : 0;
  else if (S.follow && live && wasEnd) box.scrollTop = box.scrollHeight;
}
function renderTurns(d) {
  const top = $('turns').scrollTop;
  $('turns').replaceChildren(...d.turns.slice().reverse().map(t => h('button', { class: 'turn', 'data-key': 'turn-' + t.n, 'aria-current': String(t.n === S.turn), onclick: () => { setFollow(false); open(S.session, { agent: S.agent, turn: t.n }); } },
    h('b', {}, (t.kind === 'background' ? '↩ ' : '') + (t.title || '(empty)')),
    h('small', {}, `Turn ${t.n} · ${plural(t.stats.requests, 'request')} · ${plural(t.stats.tools, 'tool')}`))));
  $('turns').scrollTop = top;
}
function renderTop(d, t) {
  $('crumb').replaceChildren(...(d.agent ? [h('button', { onclick: () => open(S.session, S.back || {}) }, '← Back to the main conversation'), h('p', { class: 'soft' }, `Inside subagent ${d.agent.type}. It has its own separate conversation, and only its final report goes back.`)] : []));
  const live = t?.status === 'open' && d.active;
  $('now').replaceChildren(h('span', { class: 'dot' + (live ? ' on' : '') }), !t ? 'Waiting for a prompt' : live ? t.now.text : t.status === 'open' ? 'Idle, turn not finished' : t.now.text);
  if (!t) return $('top').replaceChildren();
  const s = t.stats, stat = (v, label) => h('span', {}, h('b', {}, v), ' ' + label);
  $('top').replaceChildren(h('h2', {}, t.title), h('div', { class: 'stats' },
    appOf(S.session) ? stat(appOf(S.session), 'is where it’s open') : null, stat(clock(t.start), 'started'), t.durationMs ? stat(dur(t.durationMs), 'total') : null, stat(nf(s.requests), s.requests === 1 ? 'request to Claude' : 'requests to Claude'),
    stat(nf(s.tools), s.tools === 1 ? 'tool call' : 'tool calls'), stat(nf(t.files.length), t.files.length === 1 ? 'file' : 'files'), stat(k(s.input), 'tokens in last request'), stat(k(s.output), 'tokens written'), stat(money(s.cost + t.events.reduce((a, e) => a + (e.agent?.cost || 0), 0)), M.mode === 'plan' ? 'of your subscription' : 'at API prices')));
}
function renderPipe(t) {
  const ev = visible(), count = {};
  for (const e of ev) count[e.stage] = (count[e.stage] || 0) + 1;
  const at = S.step >= 0 ? ev.at(-1)?.stage : t.now.stage;
  $('pipe').replaceChildren(
    h('div', { class: 'stages' }, STAGES.map(([id, ico, name]) => h('button', { class: `stage${count[id] ? '' : ' none'}${id === at ? ' at' : ''}`, 'data-key': 'stage-' + id, 'aria-current': id === at ? 'step' : null, onclick: () => { S.stage = id; S.sel = null; render(); } },
      h('span', { class: 'ico', 'aria-hidden': 'true' }, ico), name, h('small', {}, count[id] ? '×' + count[id] : '–')))),
    h('div', { class: 'loop' }, h('span', {}, `Repeats until Claude is done · ${plural(ev.filter(e => e.kind === 'request').length, 'request')} this turn`)));
}
function renderPlayer(t) {
  $('player').hidden = !S.replay;
  if (!S.replay) return;
  const n = t.events.length, at = S.step < 0 ? n - 1 : S.step;
  const slider = h('input', { type: 'range', min: 0, max: Math.max(0, n - 1), 'aria-label': 'Step', 'data-key': 'slider', oninput: e => { stop(); setFollow(false); goto(+e.target.value); } });
  slider.value = at;
  $('player').replaceChildren(
    h('button', { 'data-key': 'play', onclick: play }, S.timer ? '⏸ Pause' : '▶ Replay this turn'),
    h('button', { 'data-key': 'prev', disabled: at <= 0, 'aria-label': 'Previous step', onclick: () => { stop(); setFollow(false); goto(at - 1); } }, '‹'), slider,
    h('button', { 'data-key': 'next', disabled: at >= n - 1, 'aria-label': 'Next step', onclick: () => { stop(); setFollow(false); goto(at + 1); } }, '›'),
    h('span', { class: 'soft num' }, `Step ${at + 1} of ${n}`),
    S.step < 0 ? '' : h('button', { 'data-key': 'all', onclick: () => { stop(); S.step = -1; render(); } }, 'Show all'));
}
// A file's name. If it is still on this computer, the name opens it and the folder button shows where it is.
async function openPath(p, how) {
  let said, bad = false;
  try { const r = await fetch('/api/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: S.session, agent: S.agent, path: p, how }) }), j = await r.json(); bad = !r.ok; said = j.said || j.error; } catch { bad = true; said = 'The dashboard server isn’t running'; }
  const t = $('toast'); t.textContent = said; t.className = bad ? 'bad' : ''; t.hidden = false; clearTimeout(openPath.t); openPath.t = setTimeout(() => { t.hidden = true; }, 4000);
}
function fileLink(p, text = base(p), kind = S.data?.onDisk?.[p]) {
  if (!kind) return h('span', { title: p }, text);
  const go = how => e => { e.preventDefault(); e.stopPropagation(); openPath(p, how); };
  return h('span', { class: 'fl' }, h('button', { class: 'flink', title: (kind === 'folder' ? 'Open this folder: ' : 'Open this file: ') + p, onclick: go('open') }, text),
    kind === 'file' ? h('button', { class: 'ffold', title: 'Show in its folder', 'aria-label': `Show ${base(p)} in its folder`, onclick: go('folder') }, '📂') : null);
}
const chip = f => h('span', { class: 'chip ' + f.how, title: f.path }, base(f.path), h('i', {}, ' ' + HOW[f.how]));
function bar(e, max) {
  if (!e.split) return null;
  return h('div', { class: 'bar', width: Math.max(4, 100 * e.input / max) + '%', role: 'img', 'aria-label': PARTS.map(([p, n]) => `${n} about ${nf(e.split[p])} tokens`).join(', ') },
    PARTS.filter(([p]) => e.split[p]).map(([p, n]) => { const i = h('i', { class: 'k-' + p, title: `${n}: about ${nf(e.split[p])} tokens` }); i.style.flex = `${e.split[p]} 1 0`; return i; }));
}
function eventRow(e, max) {
  const fresh = S.known.size && !S.known.has(e.id);
  const live = S.data.turn.status === 'open' && S.data.active;
  let right = e.kind === 'request' ? (e.usage ? k(e.input) + ' tokens' : e.status === 'waiting' && live ? 'waiting…' : '') : e.kind === 'tool' ? (e.status === 'running' ? (live ? 'running…' : 'no result') : dur(e.ms)) : e.ms ? dur(e.ms) : e.chars && e.stage === 'context' ? k(e.chars) + ' chars' : '';
  const detail = e.kind === 'request' ? (e.usage ? `${proxyOn() ? `Through ${proxyOn().name} · ` : ''}${Math.floor(100 * e.usage.cached / (e.input || 1))}% reused from cache${e.added ? ` · ${k(e.added)} tokens more than last time` : ''}` : '') : e.kind === 'thinking' ? e.text?.slice(0, 160) : e.detail;
  return h('button', { class: `ev ${e.kind}${S.sel === e.id ? ' sel' : ''}${e.status === 'running' && live ? ' running' : ''}${fresh ? ' fresh' : ''}`, 'data-key': e.id, onclick: () => { S.sel = e.id; S.stage = null; render(); } },
    h('span', { class: 'ico', 'aria-hidden': 'true' }, e.agent ? '🤖' : ICON[e.stage]),
    h('span', {}, h('span', { class: 't' }, e.agent ? `Subagent: ${e.agent.type}` : e.label), e.status === 'error' && h('span', { class: 'bad' }, ' ✕ failed'),
      detail && h('div', { class: 'd' }, detail), e.kind === 'request' && bar(e, max),
      e.files?.length ? h('span', { class: 'chips' }, e.files.slice(0, 6).map(chip), e.files.length > 6 && h('span', { class: 'chip' }, `+${e.files.length - 6}`)) : null),
    h('span', { class: 'r num' }, e.kind === 'request' ? null : swatch(groupOf(e)), right));
}
function renderRounds(t) {
  const ev = visible(), max = Math.max(1, ...t.events.map(e => e.input || 0)), groups = new Map();
  for (const e of ev) { if (!groups.has(e.round)) groups.set(e.round, []); groups.get(e.round).push(e); }
  const parts = [...groups].sort((a, b) => a[0] - b[0]).map(([n, list]) => h('div', { class: 'round' },
    h('h3', {}, `Round ${n}`, h('span', {}, n === 1 ? 'your prompt and its context go to Claude' : 'the results go back to Claude')), list.map(e => eventRow(e, max))));
  if (ev.some(e => e.split)) parts.unshift(h('div', { class: 'legend' }, h('span', {}, 'What each request holds (estimated split):'), PARTS.map(([p, n]) => h('span', {}, h('i', { class: 'key k-' + p }), n))));
  $('rounds').replaceChildren(...parts);
  S.known = new Set([...S.known, ...ev.map(e => e.id)]);
}

// Pictures: as Claude saw them (from the log), or the file on disk that a step named.
const PIC = /\.(png|jpe?g|gif|webp|svg)$/i;
function pictures(e, small) {
  const q = { session: S.session, event: e.id, ...(S.agent ? { agent: S.agent } : {}) }, list = [];
  for (let n = 0; n < (e.images || 0); n++) list.push([{ ...q, from: 'log', n }, 'As Claude saw it']);
  if (!e.images) (e.files || []).forEach((f, n) => { if (PIC.test(f.path) && S.data.onDisk[f.path]) list.push([{ ...q, from: 'disk', n }, base(f.path) + ', as it is on your disk now']); });
  if (!list.length) return null;
  return h('div', { class: 'pics' + (small ? ' small' : '') }, list.slice(0, small ? 3 : 20).map(([p, cap]) => {
    const src = '/api/image?' + new URLSearchParams(p), b = h('button', { title: cap, 'aria-label': 'Enlarge picture: ' + cap, onclick: () => { const d = $('big'); d.querySelector('img').src = src; d.querySelector('p').textContent = cap; d.showModal(); } }, h('img', { src, alt: cap, loading: 'lazy', onerror: () => b.remove() }));
    return b;
  }));
}
// The price of one request, split into what was already there, what was added, and what Claude wrote.
function madeOf(e, small) {
  const m = e.made, row = (cls, a, tokens, cost, note) => h('tr', { class: cls }, h('td', {}, a, note && h('div', { class: 'jm' }, note)), h('td', { class: 'num' }, tokens == null ? '' : nf(tokens)), h('td', { class: 'num' }, money(cost)));
  const late = m.earlier.resaved > 1000 && m.earlier.resaved > m.earlier.tokens * 0.05;
  const items = m.added.items.filter(x => x.tokens > 0).sort((a, b) => b.tokens - a.tokens), max = small ? 4 : 40;
  return [h('table', { class: 'made' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'Tokens'), h('th', { class: 'num' }, 'Cost'))), h('tbody', {},
    m.first ? null : row('', 'Earlier conversation', m.earlier.tokens, m.earlier.cost, late ? 'Part of the cache had expired or changed, so some was charged in full' : 'Mostly cached, so it’s cheap'),
    row('', m.first ? 'Everything, sent for the first time' : 'Added since the last request', m.added.tokens, m.added.cost),
    items.slice(0, max).map(x => h('tr', { class: 'sub' }, h('td', {}, swatch(x.group), x.label), h('td', { class: 'num' }, '~' + nf(x.tokens)), h('td', { class: 'num' }, m.added.cost == null ? '' : '~' + money(m.added.cost * x.tokens / (m.added.tokens || 1))))),
    items.length > max ? h('tr', { class: 'sub' }, h('td', {}, `+${items.length - max} more`), h('td', {}), h('td', {})) : null,
    row('', h('span', {}, swatch('claude'), 'What Claude wrote back'), m.output.tokens, m.output.cost), row('total', 'Total', null, m.total)))];
}
// Every file whose contents are part of the conversation, and which instruction files exist.
function filesInside(d, t) {
  const norm = p => p.replace(/\\/g, '/').toLowerCase(), inside = new Map(t.included.map(f => [norm(f.path), f]));
  const loadedText = f => t.events.flatMap(e => e.files || []).find(x => x.text && norm(x.path) === norm(f.path))?.text;
  const HOWS = { loaded: 'loaded automatically', skill: 'a skill', read: 'read by Claude' };
  return [h('section', {}, h('h3', {}, 'Instruction files'), h('table', {}, h('tbody', {}, d.instructions.map(i => { const on = inside.get(norm(i.path)); return h('tr', {}, h('td', { title: i.path }, fileLink(i.path, i.name, i.exists && 'file'), h('div', { class: 'jm' }, i.about)), h('td', { class: on ? 'good' : 'soft' }, on ? '✓ Included' : i.exists ? 'Exists, not seen in log' : 'No file')); })))),
    h('section', {}, h('h3', {}, 'All files in the conversation'), t.included.length ? t.included.map(f => { const text = loadedText(f), head = [swatch(f.how === 'read' ? 'results' : 'context'), fileKind(f), fileLink(f.path), h('span', { class: 'jm' }, ` ${HOWS[f.how]} · ~${k(f.tokens)} tokens${f.times > 1 ? ` · ${f.times} times` : ''}`)]; return text ? h('details', {}, h('summary', { title: f.path }, head), h('pre', {}, text)) : h('p', { class: 'path', title: f.path }, head); }) : h('p', { class: 'soft' }, 'None recorded.'),
      h('p', { class: 'hint' }, 'By the end of this prompt, since the conversation began or was last compacted. Text that shell commands printed is part of tool results, so it isn’t listed as a file.'))];
}
// What each hook script does, from its opening comment, with the code itself.
function hookList(d, only) {
  if (!S.hooks) { S.hooks = []; get('/api/hooks?session=' + encodeURIComponent(S.session)).then(x => { S.hooks = x; render(); }).catch(() => {}); }
  const list = S.hooks.filter(x => !only || only(x));
  if (!list.length) return [];
  return [h('section', {}, h('h3', {}, 'What these hooks do'), list.filter(x => !x.ours).map(x => h('div', { class: 'hook' }, h('b', {}, x.file ? base(x.file) : x.kind), h('div', { class: 'jm' }, `${x.event}${x.matcher ? ' · ' + x.matcher : ''} · ${x.source}`),
    h('p', {}, x.about || (x.code ? 'This script has no description at the top. Its code is below.' : x.missing ? 'The script could not be read.' : 'This hook runs a command rather than a script file.')),
    h('details', {}, h('summary', {}, x.code ? 'Show the code' : 'Show the command'), x.file && h('p', { class: 'jm path' }, fileLink(x.file, x.file, 'file')), h('pre', {}, x.code || x.command)))),
    list.some(x => x.ours) ? h('p', { class: 'hint' }, 'This dashboard’s own hook also runs here. It only notes the time of each step, and uses no tokens.') : null, h('p', { class: 'hint' }, 'Shown as the files are now. They may have been different when this prompt ran.'))];
}

const block = (title, text) => (text ? [h('h3', {}, title), h('pre', {}, text)] : []);
const rows = list => h('table', {}, h('tbody', {}, list.filter(r => r[1] != null && r[1] !== '').map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', { class: 'num' }, b)))));
function renderSide(d, t) {
  const via = /^via-/.test(S.sel || ''), id = via ? S.sel.slice(4) : S.sel;
  if (S.sel) t = turnWith(id);
  const side = $('side'), e = t.events.find(x => x.id === id), stage = S.stage && STAGES.find(s => s[0] === S.stage);
  const key = `${S.sel || ''}|${S.stage || ''}`, top = side.dataset.for === key ? side.scrollTop : 0;
  side.dataset.for = key;
  side.replaceChildren(...(e ? (via ? viaDetail(e) : eventDetail(d, e)) : stage ? stageDetail(d, t, stage) : overview(d, t)));
  side.scrollTop = top;
}
const close = () => h('button', { 'data-key': 'close', onclick: () => { S.sel = S.stage = null; render(); } }, J.view === 'journey' ? '✕ Close' : '← Turn overview');
function stageDetail(d, t, [id, ico, name, about]) {
  return [h('section', {}, close()), h('section', {}, h('h2', {}, `${ico} ${name}`), h('p', { class: 'jm' }, id === 'prompt' ? 'You' : ['think', 'reply'].includes(id) ? 'Done by Claude, the AI model' : 'Done by Claude Code, on your computer'), h('p', {}, about)),
    ...(id === 'hooks' ? hookList(d) : id === 'context' ? filesInside(d, t) : []),
    h('section', {}, h('h3', {}, 'In this turn'), rows(visible().filter(x => x.stage === id).map(x => [x.label, dur(x.ms) || clock(x.ts)])))];
}
// What the proxy did to one request. Headroom says; other proxies don't.
const DID = [[/tool_schema_compaction/, 'Shortened the tool definitions'], [/small_result_verbatim/, 'Left short command output as it was'], [/excluded:tool/, 'Skipped tool results it is set not to touch'], [/noop/, 'Found nothing to shorten'], [/lossless/, 'Shortened text without losing anything']];
function viaNote(e) {
  const u = e.usage; if (!u) return null;
  const key = [u.cached, u.saved, u.fresh, u.output].join(), all = S.via ||= new Map(), old = all.get(key);
  if (!old || (!old.request && Date.now() - old.at > 15000)) {
    all.set(key, { ...old, at: Date.now(), wait: !old });
    get('/api/headroom?key=' + key).then(x => all.set(key, { ...x, at: Date.now() }), () => all.set(key, { at: Date.now(), failed: true })).then(() => { if (S.sel === 'via-' + e.id) render(); });
  }
  return all.get(key);
}
function viaDetail(e) {
  const p = proxyOn(), head = (...more) => [h('section', {}, close()), h('section', {}, h('h2', {}, `🗜️ ${p?.name || 'Proxy'}`), ...more)];
  if (!p) return head(h('p', {}, 'No proxy is in use now.'));
  const out = head(h('p', {}, p.about + '.'), h('button', { onclick: () => { S.sel = e.id; render(); } }, 'See the request it carried →')), note = p.name === 'Headroom' ? viaNote(e) : null, r = note?.request, t = note?.totals, pc = (a, b) => (b ? ` (${(100 * a / b).toFixed(1)}%)` : '');
  const say = x => h('p', { class: 'soft' }, x);
  out.push(h('section', {}, h('h3', {}, 'What it did to this request'), ...(r ? [
    rows([['Before', nf(r.before) + ' tokens'], ['After', nf(r.after) + ' tokens'], ['Removed', nf(r.removed) + ' tokens' + pc(r.removed, r.before)], ['Time it added', dur(r.ms)]]),
    r.did.length ? [h('h3', {}, 'Its steps'), rows([...r.did.reduce((m, x) => { const n = DID.find(([re]) => re.test(x))?.[1] || x; return m.set(n, (m.get(n) || 0) + 1); }, new Map())].map(([n, c]) => [n, c > 1 ? c + ' times' : 'once']))] : null,
    h('p', { class: 'hint' }, 'These are Headroom’s own counts. They leave some things out, so they are lower than the totals Claude reports.')]
    : [say(p.name !== 'Headroom' ? `${p.name} doesn’t tell this dashboard what it does to each request.` : !e.usage ? 'The figures appear once Claude has responded.' : note.wait ? 'Asking Headroom…' : note.failed ? 'Couldn’t get this. If you have just updated the dashboard, start it again: type /dashboard in Claude Code, or close its window and run start.cmd (or start.sh).' : 'There is no record of this request. Headroom only remembers its last 10, so the dashboard notes them as they happen. It can’t show requests from before it started doing that, or from while it was closed.')])));
  if (t) out.push(h('section', {}, h('h3', {}, 'Since Headroom started'), rows([['Requests', nf(t.requests)], ['Requests it shortened', nf(t.compressed) + pc(t.compressed, t.requests)], ['Tokens removed', nf(t.removed) + pc(t.removed, t.before)], ['Saved, by its own estimate', fmt(t.saved * M.rates[M.cur], 2)], ['Time added, on average', dur(t.ms)], ['Mode', t.mode]])));
  out.push(h('section', {}, h('h3', {}, 'Where it is'), rows([['Type', p.kind], ['Hosted on', PLACE[p.where]], ['Address', p.host], ['Version', p.version], ['Status', p.up == null ? null : p.up ? 'Healthy' : 'Not healthy'], ['Passes requests to', p.upstream]]), h('p', { class: 'hint' }, 'From your setup now. Older prompts may have taken another route.')));
  return out;
}
function eventDetail(d, e) {
  const s = STAGES.find(x => x[0] === e.stage), out = [h('section', {}, close()), h('section', {}, h('h2', {}, `${ICON[e.stage]} ${e.label}`), e.detail && e.kind !== 'reply' && e.kind !== 'note' && e.kind !== 'prompt' ? h('p', { class: 'path' }, e.detail) : '', h('p', { class: 'hint' }, s[3]))];
  if (e.agent) out.push(h('section', {}, h('p', {}, e.agent.description || ''), h('p', { class: 'soft' }, `Cost so far: ${money(e.agent.cost)}`), h('button', { onclick: () => { S.back = { turn: S.turn }; setFollow(false); open(S.session, { agent: e.agent.id }); } }, 'Look inside this subagent →')));
  if (e.kind === 'request') {
    const u = e.usage;
    out.push(h('section', {}, h('h3', {}, 'Request'), rows([['Sent', clock(e.ts)], ['Model', e.model], ['Effort', e.effort], ['First output logged after', e.firstReply && dur(e.firstReply - e.ts)], ['Cost', e.cost === null ? 'price unknown' : e.cost != null && (e.usage ? '' : '~') + money(e.cost)], ['Tools available', e.tools && nf(e.tools.length)]])));
    if (e.made) out.push(h('section', {}, h('h3', {}, 'What this request cost'), madeOf(e), h('p', { class: 'hint' }, 'Totals are exact token counts. Lines marked ~ are shared out by text length.')));
    if (u) out.push(h('section', {}, h('details', {}, h('summary', {}, 'Token counts by cache'), rows([['Reused from cache', nf(u.cached)], ['Newly saved to cache', nf(u.saved)], ['Not cached', nf(u.fresh)], ['Total sent', nf(e.input)], ['Written by Claude', nf(u.output)], ['…of which thinking', u.thinking ? nf(u.thinking) : null]]))));
    out.push(...filesInside(d, turnWith(e.id)));
    if (e.split) out.push(h('section', {}, h('h3', {}, 'Whole request by type (estimate)'), bar(e, e.input), h('table', { class: 'made' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', { class: 'num' }, 'In total'), h('th', { class: 'num' }, 'New this time'))), h('tbody', {}, PARTS.map(([p, n]) => { const add = (e.made?.added.items || []).filter(x => x.group === p).reduce((a, x) => a + x.tokens, 0); return h('tr', {}, h('td', {}, swatch(p), n), h('td', { class: 'num' }, '~' + nf(e.split[p])), h('td', { class: 'num' }, add ? '~' + nf(add) : '–')); }))), h('p', { class: 'hint' }, 'The overall total is exact. The groups are estimated from text length, so the two columns are only a rough match.')));
    if (d.proxied) out.push(h('p', { class: 'hint' }, 'Your settings send requests through a local proxy. If it changes them, Claude may have received something different from what is shown here.'));
    if (e.system) out.push(h('section', {}, h('details', {}, h('summary', {}, 'System prompt'), h('pre', {}, e.system))));
    if (e.tools) out.push(h('section', {}, h('details', {}, h('summary', {}, 'Tool definitions sent'), rows(e.tools.map(x => [x.name, k(x.chars) + ' chars'])))));
    return out;
  }
  const by = { classifier: 'auto mode check', rule: 'a saved rule', mode: 'permission mode', hook: 'a hook', user: 'you', config: 'settings' };
  const p = e.permission;
  out.push(h('section', {}, rows([['Counts as', groupOf(e) && h('span', {}, swatch(groupOf(e)), GROUP[groupOf(e)])], ['Time', clock(e.ts)], ['Took', dur(e.ms)], ['Permission', p && `${p.decision === 'accept' ? 'allowed' : p.decision}${p.by ? ' · ' + (by[p.by] || p.by) : ''}`], ['Asked for permission', e.asked && clock(e.asked)], ['Size', e.chars && nf(e.chars) + ' characters']])));
  if (e.stage === 'hooks') out.push(...hookList(d, x => (e.point ? x.event === e.point : e.kind === 'hook' ? x.command === e.detail : false)));
  if (e.images || e.files?.some(f => PIC.test(f.path))) out.push(h('section', {}, h('h3', {}, 'Pictures'), pictures(e)));
  if (e.stage === 'context') out.push(...filesInside(d, turnWith(e.id)));
  if (e.files?.length) out.push(h('section', {}, h('h3', {}, 'Files'), e.files.map(f => h('p', { class: 'path' }, fileLink(f.path, f.path), h('span', { class: 'soft' }, ` · ${HOW[f.how]}${f.why ? ', ' + (WHY[f.why] || f.why) : ''}`))), e.files.some(f => f.how === 'guessed') ? h('p', { class: 'hint' }, 'Found by reading the command’s text, so this list may be incomplete or include files it never opened.') : ''));
  out.push(h('section', {}, block('What Claude asked for', e.input), block('What came back', e.result), block(e.stage === 'context' ? 'Text given to Claude' : 'Text', e.text)));
  return out;
}
function overview(d, t) {
  return [h('section', {}, h('h2', {}, 'Files in this turn'),
    t.files.length ? h('table', {}, h('tbody', {}, t.files.map(f => h('tr', {}, h('td', { class: 'path', title: f.path }, h('button', { class: 'turn', 'data-key': 'file-' + f.path, onclick: () => { S.sel = f.first; S.stage = null; render(); document.querySelector('.ev.sel')?.scrollIntoView({ block: 'center' }); } }, h('b', {}, base(f.path)), h('small', {}, Object.entries(f.hows).map(([w, n]) => HOW[w] + (n > 1 ? ` ×${n}` : '')).join(', '))), S.data.onDisk[f.path] && h('div', { class: 'under' }, fileLink(f.path, 'Open'))))))) : h('p', { class: 'soft' }, 'None recorded.')),
    t.files.some(f => f.hows.guessed) ? h('p', { class: 'hint' }, '“In a command” means the name appeared in a shell command. The file may not have been opened.') : '',
    h('section', {}, h('h2', {}, 'How to read this'), h('p', {}, 'Click a stage at the top to see what it does, or any step to see what happened in it. Replay walks through the turn one step at a time.'),
      d.hasHooks || d.agent ? '' : h('p', { class: 'hint' }, 'This session has no live hook events, so permission waits and some timings aren’t shown.'))];
}

$('follow').onclick = async () => { pause(); setFollow(true); if (J.view === 'map') setView('journey'); await loadSessions(); if (S.sessions[0]) open(S.sessions[0].id); };
$('bigx').onclick = () => $('big').close();
$('big').onclick = e => { if (e.target === $('big')) $('big').close(); };
async function start() {
  try { await loadSessions(); if (S.sessions[0]) await open(S.sessions[0].id); else $('now').textContent = 'No Claude Code sessions found'; }
  catch { $('now').textContent = 'The dashboard server isn’t running'; }
}
// The page updates itself but the server doesn't, so a new page can be talking to an old server.
addEventListener('load', () => { if (typeof chatShow === 'undefined') $('chatb').onclick = () => { const t = $('toast'); t.textContent = 'The dashboard was updated. Start it again to use chat: type /dashboard in Claude Code, or close its window and run start.cmd (or start.sh).'; t.className = 'bad'; t.hidden = false; setTimeout(() => { t.hidden = true; }, 8000); }; });
