// Prompt lifecycle dashboard. Reads Claude Code's logs; never writes to them.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFile } = require('child_process');
const { derive, slim, imagesOf } = require('./lib/parse'), cost = require('./lib/cost'), prices = require('./update-prices'), setup = require('./lib/setup'), opener = require('./lib/open'), chat = require('./lib/chat'), detect = require('./lib/detect'), { traffic, history } = require('./lib/live');
const PORT = Number(process.env.PORT) || 4517;
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const ROOT = path.join(CLAUDE, 'projects');
const EVENTS = path.join(process.env.LIFECYCLE_DATA || path.join(__dirname, 'data'), 'events');
const { Notes, KEY } = require('./lib/headroom'), notes = new Notes(path.join(path.dirname(EVENTS), 'headroom.jsonl'));
const stat = f => { try { return fs.statSync(f); } catch { return null; } };
const list = d => { try { return fs.readdirSync(d); } catch { return []; } };

// Reads a growing .jsonl file, taking only the new part each time.
const tails = new Map();
function records(file) {
  const s = stat(file);
  if (!s) return [];
  let t = tails.get(file);
  if (!t || s.size < t.offset) t = { offset: 0, rows: [] };
  tails.delete(file); tails.set(file, t);
  if (tails.size > 80) tails.delete(tails.keys().next().value);
  if (s.size > t.offset) {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(s.size - t.offset);
      const got = fs.readSync(fd, buf, 0, buf.length, t.offset);
      const end = buf.subarray(0, got).lastIndexOf(10) + 1;       // leave a half-written last line for next time
      for (const line of buf.toString('utf8', 0, end).split('\n')) {
        if (!line) continue;
        try { const r = slim(JSON.parse(line)); if (r) t.rows.push(r); } catch { /* skip a damaged line */ }
      }
      t.offset += end;
    } finally { fs.closeSync(fd); }
  }
  return t.rows;
}

const titles = new Map();
function describe(file, s) {
  const old = titles.get(file);
  if (old?.size === s.size) return old;
  let title = '', cwd = '';
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(s.size, 131072));
    fs.readSync(fd, buf, 0, buf.length, s.size - buf.length);
    const tail = buf.toString('utf8');
    const last = re => { const m = [...tail.matchAll(re)].at(-1); try { return m ? JSON.parse(m[1]) : ''; } catch { return ''; } };
    title = last(/"type":"ai-title","aiTitle":("(?:[^"\\]|\\.)*")/g);
    cwd = last(/"cwd":("(?:[^"\\]|\\.)*"),"sessionId"/g);
  } finally { fs.closeSync(fd); }
  const d = { size: s.size, title: title || old?.title || '', cwd: cwd || old?.cwd || '' };
  titles.set(file, d);
  return d;
}
function sessions() {
  const out = [];
  for (const project of list(ROOT)) for (const f of list(path.join(ROOT, project))) {
    if (!f.endsWith('.jsonl')) continue;
    const file = path.join(ROOT, project, f), s = stat(file);
    if (s?.size) out.push({ id: f.slice(0, -6), project, file, s });
  }
  out.sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
  return out;
}
const find = id => sessions().find(x => x.id === id);
const agentDir = x => path.join(x.file.slice(0, -6), 'subagents');
const agents = x => list(agentDir(x)).filter(f => f.endsWith('.meta.json')).map(f => {
  try { return { id: f.slice(6, -10), ...JSON.parse(fs.readFileSync(path.join(agentDir(x), f), 'utf8')) }; } catch { return null; }
}).filter(Boolean);

// Cost of each subagent, including any subagents it started itself.
const spent = new Map();
function agentCosts(x, meta) {
  const own = meta.map(a => {
    const file = path.join(agentDir(x), `agent-${a.id}.jsonl`), size = stat(file)?.size || 0;
    let c = spent.get(file);
    if (c?.size !== size) {
      const ev = derive(records(file), [], { agent: true }).turns;
      c = { size, cost: ev.reduce((s, t) => s + t.stats.cost, 0), tools: new Set(ev.flatMap(t => t.events).filter(e => e.kind === 'tool').map(e => e.id)) };
      spent.set(file, c);
    }
    return { ...a, ...c };
  });
  const total = (a, seen = new Set()) => (seen.has(a.id) ? 0 : (seen.add(a.id), a.cost + own.filter(b => a.tools.has(b.toolUseId)).reduce((s, b) => s + total(b, seen), 0)));
  return { by: new Map(own.map(a => [a.id, total(a)])), all: own.reduce((s, a) => s + a.cost, 0) };
}

// Exchange rates from the European Central Bank (via frankfurter.dev), kept for 12 hours. The request holds nothing about you.
const RATES = path.join(path.dirname(EVENTS), 'rates.json');
let rates = { date: '2026-12-24', USD: 1, GBP: 0.78278, EUR: 0.93502 }, ratesAt = 0;
try { const r = JSON.parse(fs.readFileSync(RATES, 'utf8')); if (r.GBP > 0 && r.EUR > 0) { rates = r; ratesAt = stat(RATES).mtimeMs; } } catch { /* none saved yet */ }
async function getRates() {
  if (Date.now() - ratesAt > 12 * 3600e3) {
    ratesAt = Date.now() - 11.5 * 3600e3;          // if this fails, try again in half an hour
    try {
      const j = await (await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=GBP,EUR', { signal: AbortSignal.timeout(4000) })).json();
      if (j.rates?.GBP > 0 && j.rates?.EUR > 0) {
        rates = { date: String(j.date), USD: 1, GBP: j.rates.GBP, EUR: j.rates.EUR }; ratesAt = Date.now();
        fs.mkdirSync(path.dirname(RATES), { recursive: true }); fs.writeFileSync(RATES, JSON.stringify(rates));
      }
    } catch { /* offline: keep the last known rates */ }
  }
  return rates;
}

// One session, or one subagent inside it, as turns.
function load(x, agentId) {
  const meta = agents(x);
  if (agentId) {
    if (!meta.some(a => a.id === agentId)) return null;
    const d = derive(records(path.join(agentDir(x), `agent-${agentId}.jsonl`)), [], { agent: true, finished: !!meta.find(a => a.id === agentId).finished });
    return { ...d, meta, agent: meta.find(a => a.id === agentId) };
  }
  return { ...derive(records(x.file), records(path.join(EVENTS, x.id + '.jsonl'))), meta };
}
function view(x, agentId, n, whole) {
  const d = load(x, agentId);
  if (!d) return null;
  const turn = d.turns.find(t => t.n === n) || d.turns.at(-1);
  const costs = agentCosts(x, d.meta);
  const byTool = new Map(d.meta.map(a => [a.toolUseId, a]));
  for (const e of (whole ? d.turns.flatMap(t => t.events) : turn?.events || [])) {
    const a = e.kind === 'tool' && byTool.get(e.id);
    if (a) e.agent = { id: a.id, type: a.agentType, description: a.description, finished: !!a.finished, cost: costs.by.get(a.id) || 0 };
  }
  const agentCost = t => t.events.reduce((s, e) => s + (e.kind === 'tool' && byTool.has(e.id) ? costs.by.get(byTool.get(e.id).id) || 0 : 0), 0);
  // The whole session: every prompt with all its steps, except any that were tucked away.
  const chapters = whole && d.turns.map(t => {
    const full = !whole.shut.has(t.n), reply = t.events.findLast(e => e.kind === 'reply');
    return { ...t, files: undefined, folded: !full, total: t.stats.cost + agentCost(t), ctx: t.events.findLast(e => e.ctx)?.ctx, events: full ? t.events : t.events.filter(e => e.kind === 'prompt' || e === reply || (e.stage === 'done')) };
  });
  // Which of the files named here are still on this computer.
  const onDisk = {};
  for (const e of chapters ? chapters.flatMap(t => t.events) : turn?.events || []) for (const f of e.files || []) onDisk[f.path] ??= opener.kindOf(d.cwd, f.path) || undefined;
  for (const f of [...(turn?.included || []), ...(turn?.files || []), ...(chapters || []).flatMap(t => (t.folded ? [] : t.included || []))]) onDisk[f.path] ??= opener.kindOf(d.cwd, f.path) || undefined;
  const active = Date.now() - x.s.mtimeMs < 15 * 60000;
  return {
    id: x.id, project: x.project, title: d.title, cwd: d.cwd, version: d.version, active,
    agent: d.agent && { id: d.agent.id, type: d.agent.agentType, description: d.agent.description },
    turns: d.turns.map(({ events, files, included, ...t }) => ({ ...t, fileCount: files.length })),
    sessionCost: d.turns.reduce((s, t) => s + t.stats.cost, 0) + (d.agent ? 0 : costs.all),
    chapters: chapters || undefined,
    onDisk, turn, instructions: setup.instructions(d.cwd, x.project), proxied: !!process.env.ANTHROPIC_BASE_URL || proxied(),
    hasHooks: !!stat(path.join(EVENTS, x.id + '.jsonl')),
  };
}
// Totals for a session, including its subagents.
function stats(x) {
  const meta = agents(x), d = load(x), sub = meta.map(a => ({ a, turns: derive(records(path.join(agentDir(x), `agent-${a.id}.jsonl`)), [], { agent: true }).turns }));
  const costs = agentCosts(x, meta), byTool = new Map(meta.map(a => [a.toolUseId, a.id]));
  const out = { title: d.title, start: d.turns[0]?.start, end: Math.max(0, ...d.turns.map(t => t.end || t.start)), prompts: d.turns.filter(t => t.kind === 'human').length, turns: d.turns.length, agents: meta.length, agentCost: costs.all,
    working: d.turns.reduce((s, t) => s + (t.durationMs || 0), 0), requests: 0, tools: 0, unpriced: 0, tokens: { cached: 0, saved: 0, fresh: 0, output: 0, thinking: 0 }, cost: { read: 0, write: 0, output: 0, total: 0 }, models: {}, toolNames: {} };
  const files = new Set();
  for (const t of [...d.turns, ...sub.flatMap(s => s.turns)]) {
    for (const f of t.files) if (['read', 'edited', 'written', 'loaded'].some(h => f.hows[h])) files.add(f.path.toLowerCase());
    for (const e of t.events) {
      if (e.kind === 'tool') { out.tools++; out.toolNames[e.tool] = (out.toolNames[e.tool] || 0) + 1; }
      if (e.kind !== 'request' || !e.usage) continue;
      out.requests++;
      for (const k of Object.keys(out.tokens)) out.tokens[k] += e.usage[k];
      const m = out.models[e.model] ??= { requests: 0, tokens: 0, cost: 0 };
      m.requests++; m.tokens += e.input + e.usage.output;
      if (!e.bill) { out.unpriced++; continue; }
      m.cost += e.bill.total;
      for (const k of Object.keys(out.cost)) out.cost[k] += e.bill[k];
    }
  }
  out.files = files.size;
  out.perPrompt = d.turns.map(t => ({ n: t.n, title: t.title, kind: t.kind, requests: t.stats.requests, tools: t.stats.tools, cost: t.stats.cost + t.events.reduce((s, e) => s + (costs.by.get(byTool.get(e.id)) || 0), 0) }));
  return out;
}
const LIMITS = path.join(path.dirname(EVENTS), 'limits.json');
function limits() {
  try {
    const l = JSON.parse(fs.readFileSync(LIMITS, 'utf8'));
    for (const k of ['five_hour', 'seven_day']) if (l[k]?.resets && l[k].resets < Date.now()) delete l[k];      // that window has ended
    return l;
  } catch { return null; }
}

function proxied() { try { return !!JSON.parse(fs.readFileSync(path.join(CLAUDE, 'settings.json'), 'utf8')).env?.ANTHROPIC_BASE_URL; } catch { return false; } }

// Images: exactly what Claude saw, from the log, or a file on disk that this step named.
const IMG = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
function image(x, q) {
  const agent = q.get('agent'), id = q.get('event'), n = Number(q.get('n')) || 0;
  if (agent && !agents(x).some(a => a.id === agent)) return null;
  if (q.get('from') === 'log') {
    for (const r of records(agent ? path.join(agentDir(x), `agent-${agent}.jsonl`) : x.file)) {
      if (r.type !== 'user' || !Array.isArray(r.message?.content)) continue;
      const block = r.message.content.find(b => b.type === 'tool_result' && b.tool_use_id === id);
      const pic = (block ? imagesOf(block.content) : r.uuid === id ? imagesOf(r.message.content) : [])[n];
      if (pic && Object.values(IMG).includes(pic.source.media_type)) return { type: pic.source.media_type, data: Buffer.from(pic.source.data, 'base64') };
    }
    return null;
  }
  const d = load(x, agent), f = d?.turns.flatMap(t => t.events).find(e => e.id === id)?.files?.[n]?.path, type = f && IMG[path.extname(f).slice(1).toLowerCase()];
  const file = type && opener.locate(d.cwd, f), s = file && stat(file);
  return s?.isFile() && s.size < 25e6 ? { type, data: fs.readFileSync(file) } : null;
}

// Opens one file or its folder, but only a path that this session's own record names.
async function openFile(x, { agent, path: p, how }) {
  const d = load(x, agent || undefined);
  if (!d || typeof p !== 'string') return null;
  const named = d.turns.some(t => t.included.some(f => f.path === p) || t.files.some(f => f.path === p) || t.events.some(e => e.files?.some(f => f.path === p)))
    || setup.instructions(d.cwd, x.project).some(i => i.path === p) || setup.hooks(d.cwd).some(h => h.file === p);
  return named && opener.kindOf(d.cwd, p) ? opener.start(opener.plan(opener.locate(d.cwd, p), how)) : null;
}
function body(req) {
  return new Promise((ok, no) => { let s = ''; req.setEncoding('utf8'); req.on('data', c => { s += c; if (s.length > 20000) { no(Error('Too long')); req.destroy(); } }); req.on('end', () => { try { ok(JSON.parse(s) || {}); } catch (e) { no(e); } }); req.on('error', no); });
}

// How this computer is set up. Looking takes a second or two, so the last answer is kept for a while.
let found = null, looking = null, foundAt = 0;
function setupNow(fresh) {
  if (!looking && (fresh || Date.now() - foundAt > 20000)) looking = detect.detect().then(d => { found = d; foundAt = Date.now(); return d; }).catch(e => { console.error(e.message); return found; }).finally(() => { looking = null; });
  return found && !fresh ? Promise.resolve(found) : looking;
}
const quick = new Map();                     // reading a session again only when its files have grown
function lookAt(x) {
  const files = [x.file, path.join(EVENTS, x.id + '.jsonl')], sig = files.map(f => stat(f)?.size || 0).join();
  if (quick.get(x.id)?.sig !== sig) {
    const d = load(x), connectors = new Set();
    for (const t of d.turns) for (const e of t.events) {
      if (e.tool?.startsWith('mcp__')) connectors.add(e.tool.split('__')[1]);
      if (e.kind === 'context' && e.text) for (const m of e.text.matchAll(/\bmcp__([\w-]+?)__/g)) connectors.add(m[1]);
    }
    quick.set(x.id, { sig, title: d.title, turn: d.turns.at(-1), connectors: [...connectors], log: history(d.turns) });
    if (quick.size > 20) quick.delete(quick.keys().next().value);
  }
  return quick.get(x.id);
}
// What each open session is doing, for the map.
async function live(log) {
  const s = await setupNow(), now = Date.now(), all = sessions(), used = new Map();
  if (!s) return { sessions: [], connectors: [] };
  const open = chat.withChats(detect.openSessions(new Map()).filter(o => s.running.some(r => r.pid === o.pid) || now - o.updated < 30000).map(o => ({ ...o, ...(({ app, shell }) => ({ app, shell }))(s.running.find(r => r.pid === o.pid) || o) })));
  // Older versions keep no record of open sessions, so fall back to logs that are being written.
  for (const x of all.slice(0, 10)) if (now - x.s.mtimeMs < 120e3 && !chat.hasEnded(x.id) && !open.some(o => o.id === x.id)) open.push({ id: x.id, folder: '', app: 'Claude Code', shell: '' });
  const out = open.map(o => {
    const x = all.find(a => a.id === o.id);
    if (!x) return { id: o.id, title: '', folder: o.folder, app: o.app, shell: o.shell, state: 'idle', active: [], recent: [] };
    const q = lookAt(x), going = q.turn?.status === 'open' && o.status !== 'idle' && now - x.s.mtimeMs < 30 * 60e3, t = traffic(q.turn, going, now);
    if (going || t.recent.length) for (const f of list(agentDir(x)).filter(f => f.endsWith('.jsonl'))) {
      const file = path.join(agentDir(x), f), m = stat(file);
      if (now - (m?.mtimeMs || 0) > 60e3) continue;
      const a = traffic(derive(records(file), [], { agent: true }).turns.at(-1), going, now, f);
      t.active.push(...a.active); t.recent.push(...a.recent.filter(r => r.to !== 'you'));
    }
    for (const c of q.connectors) used.set(c, detect.connector(s.mcp, c));
    const waits = t.active.some(a => a.asked);
    return { id: o.id, title: q.title || '', folder: o.folder || x.project, app: o.app, shell: o.shell, state: waits ? 'asking' : going ? 'working' : 'idle', doing: going ? q.turn.now.text : '', ...t, ...(log ? { log: q.log } : {}) };
  });
  return { sessions: out, connectors: [...used.values(), ...[...s.mcp].filter(([k]) => !used.has(k)).map(([id, m]) => ({ id, ...m }))] };
}

// Prices once a day, and a fresh count of your spending every three minutes while the page is in use.
const USAGE = path.join(path.dirname(EVENTS), 'usage.json');
let pricesAt = stat(prices.FILE)?.mtimeMs || 0, scanning = false;
async function upkeep() {
  if (Date.now() - pricesAt > 864e5) { pricesAt = Date.now() - 864e5 + 3600e3; try { await prices.update(); pricesAt = Date.now(); cost.reload(); spent.clear(); } catch (e) { console.error('Prices not updated: ' + e.message); } }
  if (!scanning && Date.now() - (stat(USAGE)?.mtimeMs || 0) > 180e3) { scanning = true; spawn(process.execPath, [path.join(__dirname, 'scan.js')], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true }).on('close', () => { scanning = false; }).on('error', () => { scanning = false; }); }
}
// Chatting. Claude may only start in a folder it has already been used in, and always asks the person where it would in a terminal.
const CHAT = process.env.LIFECYCLE_CHAT !== 'off';
const isDir = d => !!d && !setup.isNetwork(d) && !!stat(d)?.isDirectory();
function chatFolders() {
  const out = new Map();
  for (const x of sessions().slice(0, 200)) { const d = describe(x.file, x.s).cwd; if (d && !out.has(d.toLowerCase()) && isDir(d)) out.set(d.toLowerCase(), { path: d, name: path.basename(d) || d }); if (out.size >= 25) break; }
  return [...out.values()];
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const openNow = id => detect.openSessions(new Map()).some(o => o.id === id && alive(o.pid));
function chatInfo(id) {
  if (!CHAT) return { ready: false, why: 'Chat is turned off here.', folders: [] };
  const ready = !!chat.program(), x = id && find(id), cwd = x && describe(x.file, x.s).cwd; let session = null;
  if (x && isDir(cwd)) {
    const d = load(x), q = d.turns.flatMap(t => t.events).filter(e => e.kind === 'request' && e.usage).at(-1), expired = !q || Date.now() - (q.lastReply || q.ts) > 60 * 60e3;
    session = { id: x.id, title: d.title, cwd, open: openNow(x.id), tokens: q ? q.input + q.usage.output : 0, expired, cost: q ? cost.costOf(q.model, { fresh: 0, cached: 0, saved: q.input, output: 0 }) : 0 };
  }
  return { ready, why: ready ? '' : 'Claude Code wasn’t found on this computer.', folders: chatFolders(), session };
}
function chatPost(what, b) {
  if (!CHAT) throw Error('Chat is turned off here.');
  const text = String(b.text || '').trim(), c = b.chat && chat.get(b.chat);
  if (what === 'start') {
    if (!text) throw Error('Write a message first.');
    if (!chat.MODELS.includes(b.model || '') || !Object.hasOwn(chat.MODES, b.mode || 'ask')) throw Error('That option isn’t available.');
    const x = b.session && find(b.session), cwd = x ? describe(x.file, x.s).cwd : chatFolders().find(f => f.path === b.folder)?.path;
    if (!isDir(cwd)) throw Error('That folder isn’t available.');
    const n = chat.start({ cwd, session: x?.id, fork: !!x && openNow(x.id), model: b.model, mode: b.mode }); n.say(text); return { chat: n.id };
  }
  if (!c || c.over) throw Error('This chat has closed.');
  if (what === 'send') { if (!text) throw Error('Write a message first.'); if (c.busy) throw Error('Claude is still working.'); c.say(text); }
  else if (what === 'answer') { const a = b.answers && typeof b.answers === 'object' ? Object.fromEntries(Object.entries(b.answers).map(([q, v]) => [q, String(v)])) : undefined; if (!c.answer(b.id, { allow: b.allow === true, answers: a })) throw Error('That question has already been answered.'); }
  else if (what === 'stop') c.stop(); else if (what === 'close') c.close(); else throw Error('Not found');
  return { ok: true };
}
function chatStream(id, req, res) {
  const c = chat.get(id); res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  if (!c) return res.end('event: gone\ndata: {}\n\n');
  const send = e => res.write(`data: ${JSON.stringify(e)}\n\n`);
  c.log.forEach(send); c.listeners.add(send); req.on('close', () => c.listeners.delete(send));
}
// Finding savings reads every recent log, so it runs apart from the server, once at a time for each period.
const saves = new Map();
function savings(days) {
  const old = saves.get(days);
  if (old && Date.now() - old.at < 120e3) return old.job;
  const job = new Promise((ok, no) => execFile(process.execPath, [path.join(__dirname, 'savings.js'), String(days), '--json'], { windowsHide: true, timeout: 120e3, maxBuffer: 32e6 }, (e, text) => { if (e) return no(e); try { ok(JSON.parse(text)); } catch (x) { no(x); } }));
  job.catch(() => saves.delete(days)); saves.set(days, { at: Date.now(), job });
  return job;
}
function money() {
  upkeep();
  let u = {}; try { u = JSON.parse(fs.readFileSync(USAGE, 'utf8')); } catch { /* still counting */ }
  return { prices: cost.checked(), month: u.month ?? null, first: u.first, background: u.background ?? null, sessions: u.sessions, last: u.last, days: u.days, limits: limits() };
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const PAGES = { '/': 'index.html', '/app.js': 'app.js', '/journey.js': 'journey.js', '/stats.js': 'stats.js', '/space.js': 'space.js', '/map.js': 'map.js', '/savings.js': 'savings.js', '/chat.js': 'chat.js', '/style.css': 'style.css' };
const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'no-store');
  const json = (o, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  // Your logs are private: answer only this computer, and only its own page (not another website open in the browser).
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return json({ error: 'Not allowed' }, 403);
  if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']) && req.url.startsWith('/api')) return json({ error: 'Not allowed' }, 403);
  // Besides reading, the page can open files and chat. Browsers always say which site a POST came from, so it must be this one.
  if (req.method === 'POST' && (![`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`].includes(req.headers.origin) || req.headers['content-type'] !== 'application/json')) return json({ error: 'Not allowed' }, 403);
  // Only for a copy running in the background, which has no window to close.
  if (req.method === 'POST' && req.url === '/api/quit' && BACKGROUND) { json({ ok: true }); return setTimeout(() => process.exit(), 100); }
  if (req.method === 'POST' && req.url.startsWith('/api/chat/')) return body(req).then(b => json(chatPost(req.url.slice(10), b))).catch(e => json({ error: e.message }, 400));
  if (req.method === 'POST' && req.url === '/api/open') {
    return body(req).then(async b => { const x = find(b.session), said = x && await openFile(x, b); said ? json({ said }) : json({ error: 'That file isn’t there any more' }, 404); }).catch(() => json({ error: 'It couldn’t be opened' }, 400));
  }
  if (req.method !== 'GET') return json({ error: 'Read only' }, 405);
  try {
    const u = new URL(req.url, 'http://localhost');
    if (PAGES[u.pathname]) {
      const f = PAGES[u.pathname];
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] + '; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'public', f)));
    }
    if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (u.pathname === '/api/sessions') return json(sessions().slice(0, 150).map(x => {
      const d = describe(x.file, x.s);
      return { id: x.id, title: d.title, folder: d.cwd ? path.basename(d.cwd) : x.project, at: x.s.mtimeMs };
    }));
    if (u.pathname === '/api/view') {
      const x = find(u.searchParams.get('session'));
      const v = x && view(x, u.searchParams.get('agent'), Number(u.searchParams.get('turn')) || 0,
        u.searchParams.has('whole') && { shut: new Set((u.searchParams.get('shut') || '').split(',').map(Number)) });
      return v ? json(v) : json({ error: 'Session not found' }, 404);
    }
    if (u.pathname === '/api/rates') return getRates().then(r => json({ ...r, ...money() }));
    if (u.pathname === '/api/live') return live(u.searchParams.has('log')).then(json, e => { console.error(e); json({ error: 'Could not read the open sessions' }, 500); });
    if (u.pathname === '/api/setup') return setupNow(u.searchParams.has('fresh')).then(d => (d ? json({ ...d, origin: undefined, mcp: [...d.mcp].map(([id, m]) => ({ id, ...m })), running: chat.withChats(d.running.filter(r => alive(r.pid))).map(({ pid, cwd, ...r }) => r) }) : json({ error: 'Could not check the setup' }, 500)));
    if (u.pathname === '/api/chat/info') return json(chatInfo(u.searchParams.get('session')));
    if (u.pathname === '/api/chat/stream') return chatStream(u.searchParams.get('chat'), req, res);
    if (u.pathname === '/api/savings') return savings(u.searchParams.has('change') ? '--change=' + (Number(u.searchParams.get('change')) || 0) : u.searchParams.get('days') === '7' ? 7 : 30).then(json, e => { console.error(e.message); json({ error: 'Could not work out the savings' }, 500); });
    if (u.pathname === '/api/about') return json({ app: 'prompt-lifecycle', build: BUILD, data: DATA_KEY, background: BACKGROUND, chatting: chat.active() });
    if (u.pathname === '/api/headroom') { const key = u.searchParams.get('key') || ''; return KEY.test(key) ? setupNow().then(d => notes.find(key, d?.origin)).then(json, e => { console.error(e.message); json({ error: 'Could not ask Headroom' }, 500); }) : json({ error: 'Not found' }, 404); }
    if (u.pathname === '/api/limits') return json(limits());
    if (u.pathname === '/api/stats') { const x = find(u.searchParams.get('session')); return x ? json({ ...stats(x), usage: money() }) : json({ error: 'Session not found' }, 404); }
    if (u.pathname === '/api/hooks') { const x = find(u.searchParams.get('session')); return json(x ? setup.hooks(load(x).cwd) : []); }
    if (u.pathname === '/api/image') {
      const x = find(u.searchParams.get('session')), pic = x && image(x, u.searchParams);
      if (!pic) return json({ error: 'Image not available' }, 404);
      res.writeHead(200, { 'Content-Type': pic.type, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      return res.end(pic.data);
    }
    if (u.pathname === '/api/stream') return stream(u.searchParams.get('session'), req, res);
    json({ error: 'Not found' }, 404);
  } catch (e) { console.error(e); if (!res.headersSent) json({ error: 'Could not read this session' }, 500); else res.end(); }
});

// Tells the page when the open session, or the newest session, changes.
// In the background there is no window to close, so it stops by itself once no page has been open for a while.
const BACKGROUND = !!process.env.LIFECYCLE_BACKGROUND, QUIET = Number(process.env.LIFECYCLE_QUIET) || 30 * 60e3, { build, key } = require('./open'), BUILD = build(), DATA_KEY = key(path.resolve(path.dirname(EVENTS)));
let pages = 0, lastPage = Date.now();
if (BACKGROUND && require.main === module) setInterval(() => { if (pages || chat.active()) lastPage = Date.now(); else if (Date.now() - lastPage > QUIET) process.exit(); }, Math.min(30e3, QUIET / 2)).unref();
function stream(id, req, res) {
  pages++; req.on('close', () => { pages--; lastPage = Date.now(); });
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('retry: 1500\n\n');
  const x = find(id);
  let sig = '', newest = '', ticks = 0;
  const check = () => {
    try {
      if (x) {
        const s = [x.file, path.join(EVENTS, x.id + '.jsonl'), ...list(agentDir(x)).map(f => path.join(agentDir(x), f))].map(f => stat(f)?.size || 0).join();
        if (sig && s !== sig) res.write('event: change\ndata: {}\n\n');
        sig = s;
      }
      if (ticks++ % 5 === 0) {
        const top = sessions()[0]?.id || '';
        if (top !== newest) res.write(`event: newest\ndata: ${JSON.stringify({ id: top })}\n\n`);
        newest = top;
      }
    } catch (e) { console.error(e.message); }
  };
  check();
  const timer = setInterval(check, 400);
  req.on('close', () => clearInterval(timer));
}

if (require.main === module) {
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. The dashboard may already be running: http://localhost:${PORT}` : e.message); process.exit(1); });
  process.on('exit', chat.closeAll); for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit());
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Prompt lifecycle dashboard: http://localhost:${PORT}`);
    // Headroom forgets quickly, so note what it did while it still knows.
    setupNow(); setInterval(() => { if (found?.origin) notes.collect(found.origin).catch(() => {}); }, 8000).unref();
  });
}
module.exports = { sessions, view, load, records };
