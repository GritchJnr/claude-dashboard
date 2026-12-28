// Turns a Claude Code session log (plus hook events) into turns made of lifecycle events.
const { costOf, partsOf, usageOf } = require('./cost');
const MAX = 3000;
const ms = t => (typeof t === 'number' ? t : Date.parse(t)) || 0;
const cut = (s, n = MAX) => (s.length > n ? s.slice(0, n) + `\n… ${(s.length - n).toLocaleString('en')} more characters` : s);

// Text of a message, tool result or attachment. Images count as a note, not as their raw data.
function textOf(c) {
  if (c == null) return '';
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(textOf).filter(Boolean).join('\n');
  if (c.type === 'image' || c.type === 'document') return `[${c.type}]`;
  if (c.type === 'tool_reference') return `[tool loaded: ${c.tool_name}]`;
  if (typeof c.text === 'string') return c.text;
  if (c.content !== undefined) return textOf(c.content);
  return JSON.stringify(c);
}

const imagesOf = c => (Array.isArray(c) ? c.filter(b => b.type === 'image' && b.source?.type === 'base64') : []);

// Keeps only what the dashboard needs from the very large record types.
function slim(r) {
  if (r.type === 'api-request-blob' || r.type === 'data-flow-records') return null;
  if (r.type === 'api-request-shape') {
    const sys = (r.shape?.system || []).map(textOf);
    return { type: r.type, shapeHash: r.shapeHash, system: cut(sys.join('\n\n'), 20000), systemChars: sys.join('').length,
      tools: (r.shape?.tools || []).map(t => ({ name: t.name || t.type, chars: JSON.stringify(t).length })) };
  }
  return r;
}

const EXT = 'jsonl?|jsx?|mjs|cjs|tsx?|py|md|html?|css|ya?ml|toml|txt|csv|sh|ps1|cmd|bat|sql|png|jpe?g|svg|gif|pdf|docx|xlsx|pptx|ini|cfg|conf|lock|xml|rb|go|rs|java|cs|cpp|c|h|env|log';
const PATHISH = new RegExp(`(?:[A-Za-z]:[\\\\/]|~[\\\\/]|\\.{0,2}[\\\\/])?[\\w.\\-*]+(?:[\\\\/][\\w.\\-*]+)*\\.(?:${EXT})(?![\\w.])`, 'g');
function guessFiles(cmd) {
  const noBody = String(cmd || '').replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3').replace(/\bhttps?:\/\/\S+/g, ' ');
  return [...new Set((noBody.match(PATHISH) || []).filter(f => !/^(console|Math)\.log$/.test(f)))].slice(0, 15);
}
function filesOf(name, input = {}) {
  const f = (path, how) => (path ? [{ path: String(path), how }] : []);
  switch (name) {
    case 'Read': return f(input.file_path, 'read');
    case 'Edit': case 'MultiEdit': return f(input.file_path, 'edited');
    case 'Write': return f(input.file_path, 'written');
    case 'NotebookEdit': return f(input.notebook_path, 'edited');
    case 'Grep': case 'Glob': return f(input.path, 'searched');
    case 'Bash': case 'PowerShell': return guessFiles(input.command).map(path => ({ path, how: 'guessed' }));
    default: return [];
  }
}
function toolLabel(name, i = {}) {
  const v = i.file_path || i.notebook_path || i.description || i.skill || i.pattern || i.query || i.url || i.command || i.title || '';
  return String(v).replace(/\s+/g, ' ').slice(0, 160);
}

const CONTEXT = {
  environment: ['Environment details', 'Your folder, operating system and shell.'],
  model: ['Model details', 'Which model is answering, and its knowledge cutoff.'],
  deferred_tools_delta: ['List of extra tools', 'Names of tools Claude can load if it needs them. Their full definitions are left out to save space.'],
  agent_listing_delta: ['List of subagents', 'The helper agents Claude can hand work to.'],
  mcp_instructions_delta: ['Connector instructions', 'Guidance from connected services (MCP servers).'],
  skill_listing: ['List of skills', 'Names and short descriptions only. A skill’s full file loads when it is used.'],
  auto_mode: ['Auto mode rules', 'How Claude should behave when it can act without asking each time.'],
  session_context: ['Account details', 'Basic details about your account.'],
  date: ['Today’s date', 'The current date.'],
  remote_session_change: ['Git attribution settings', 'How to sign commits and pull requests.'],
  instructions: ['Instruction and memory files', 'CLAUDE.md files, rules and the project’s memory index.'],
  nested_memory: ['Folder instructions', 'An instruction file loaded because Claude worked in that folder.'],
  edited_text_file: ['File changed outside Claude', 'A file Claude had read was changed, so Claude is told.'],
  file: ['File you attached', 'A file mentioned with @ in your prompt.'],
  total_tokens_reminder: ['Token usage reminder', 'How much has been used so far.'],
  critical_system_reminder: ['System reminder', 'A short reminder added by Claude Code.'],
  silent_turn_reminder: ['Progress reminder', 'Asks Claude to keep you updated.'],
  queued_command: ['Message delivered mid-turn', 'A message or background result that arrived while Claude was working.'],
};
const LOG_ONLY = new Set(['prompt_snapshot', 'credential_org', 'command_permissions', 'deferred_tools_record', 'thinking_drop']);

function promptKind(r, text) {
  if (r.isCompactSummary) return 'summary';
  if (/^\s*<(local-command-|bash-(stdout|stderr))/.test(text)) return 'local';
  if (r.rowSource === 'local' && /^\s*<command-name>/.test(text)) return 'local';
  if (/^\[Request interrupted by user/.test(text)) return 'interrupt';
  const o = r.origin?.kind;
  if (o === 'peer' || o === 'task-notification') return 'background';
  if (r.isMeta) return 'injected';
  if (/^\s*<task-notification>/.test(text)) return 'background';
  return 'human';
}
function promptTitle(text, r) {
  const cmd = text.match(/<command-name>\s*([^<]+?)\s*<\/command-name>/);
  if (cmd) return (cmd[1] + ' ' + (text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] || '')).trim();
  if (r.origin?.kind === 'peer') return `Report from ${r.origin.name || 'another agent'}`;
  const sum = text.match(/<summary>([\s\S]*?)<\/summary>/);
  if (sum) return sum[1].trim();
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function derive(records, hookEvents = [], { agent = false, finished = false } = {}) {
  const turns = [], tools = new Map(), requests = new Map(), shapes = new Map(), seen = new Set();
  let title = '', cwd = '', turn = null, round = 0, pending = [], n = 0, lastReq = null, version = '';
  const size = { system: 0, tools: 0, context: 0, prompts: 0, results: 0, claude: 0 };

  const add = e => {
    e.id ??= 'e' + n++;
    if (!turn) { pending.push(e); return e; }
    e.round ??= round + 1;             // belongs to the next request, which will carry it
    turn.events.push(e);
    return e;
  };
  const startTurn = (r, text, kind) => {
    turn = { n: turns.length + 1, id: r.uuid, promptId: r.promptId, kind, title: promptTitle(text, r), start: ms(r.timestamp), end: 0, status: 'open', events: [] };
    turns.push(turn);
    round = 0;
    for (const e of pending) { e.round = 1; e.early = true; turn.events.push(e); }
    pending = [];
    add({ id: r.uuid, stage: 'prompt', kind: 'prompt', label: kind === 'human' ? (agent ? 'Task given to this subagent' : 'You sent a prompt') : 'A background result started this turn', detail: turn.title, text: cut(text), chars: text.length, ts: turn.start, images: imagesOf(r.message?.content).length || undefined });
  };
  const newRequest = (id, ts, o = {}) => {
    round++;
    const shape = shapes.get(o.shapeHash);
    if (shape) { size.system = shape.systemChars; size.tools = shape.tools.reduce((a, t) => a + t.chars, 0); }
    const e = { id: 'req-' + id, stage: 'request', kind: 'request', label: `Request ${round} sent to Claude`, ts, round, model: o.model, effort: o.effort,
      split: { ...size }, tools: shape?.tools, system: shape?.system, status: 'waiting' };
    requests.set(id, e);
    lastReq = e;
    if (turn) turn.events.push(e); else pending.push(e);
    return e;
  };

  for (const r of records) {
    if (r.uuid) { if (seen.has(r.uuid)) continue; seen.add(r.uuid); }
    if (!agent && r.isSidechain) continue;
    if (r.cwd) cwd = r.cwd;
    if (r.version) version = r.version;
    const ts = ms(r.timestamp);
    if (r.type === 'ai-title') title = r.aiTitle || title;
    else if (r.type === 'custom-title') title = r.customTitle || title;
    else if (r.type === 'api-request-shape') shapes.set(r.shapeHash, r);
    else if (r.type === 'api-request') {
      const src = r.querySource || '';
      if (!/^(repl_main_thread|sdk|agent:)/.test(src)) {
        add({ stage: 'request', kind: 'side', label: 'Side request', detail: src, text: 'A separate model call Claude Code makes for its own features. It is not part of the conversation.', ts });
      } else if (requests.has(r.id)) requests.get(r.id).ts = ts;
      else newRequest(r.id, ts, { model: r.params?.model, effort: r.params?.output_config?.effort, shapeHash: r.shapeHash });
    } else if (r.type === 'user') {
      const c = r.message?.content;
      const results = Array.isArray(c) ? c.filter(b => b.type === 'tool_result') : [];
      for (const b of results) {
        const text = textOf(b.content), t = tools.get(b.tool_use_id), pics = imagesOf(b.content);
        if (t && pics.length) t.images = pics.length;
        size.results += text.length;
        if (!t) continue;
        t.end = ts; t.status = b.is_error ? 'error' : 'done'; t.result = cut(text); t.chars = text.length;
        t.permission = r.permissionDecision ? { decision: r.permissionDecision.decision, by: r.permissionDecision.reasonType || r.permissionDecision.source } : undefined;
      }
      if (results.length) continue;
      const text = textOf(c);
      if (!text.trim()) continue;
      const kind = promptKind(r, text);
      if (r.invokedSkill) {
        size.context += text.length;
        const dir = text.match(/^Base directory for this skill: (.+)/)?.[1]?.trim();
        add({ stage: 'context', kind: 'skill', label: `Skill loaded: ${r.invokedSkill.name}`, detail: 'The skill’s full instructions are now in the conversation.', text: cut(text), chars: text.length, ts,
          files: [{ path: dir ? dir + (dir.includes('\\') ? '\\' : '/') + 'SKILL.md' : r.invokedSkill.path || r.invokedSkill.name, how: 'loaded' }] });
      } else if (kind === 'interrupt') {
        add({ stage: 'done', kind: 'interrupt', label: 'You interrupted Claude', ts });
        if (turn) { turn.status = 'interrupted'; turn.end = ts; }
      } else if (kind === 'summary') {
        size.context += text.length;
        add({ stage: 'context', kind: 'compact', label: 'Conversation summary', detail: 'Replaces the older messages after compaction.', text: cut(text), chars: text.length, ts });
      } else if (kind === 'injected') {
        size.context += text.length;
        add({ stage: 'context', kind: 'context', label: 'Note added by Claude Code', text: cut(text), chars: text.length, ts });
      } else if (kind === 'local') {
        add({ stage: 'hooks', kind: 'local', label: 'Local command', detail: 'Ran inside Claude Code rather than being sent as a prompt.', text: cut(text), ts });
      } else { size.prompts += text.length; startTurn(r, text, kind); }
    } else if (r.type === 'attachment') {
      const a = r.attachment || {};
      if (/^hook_/.test(a.type)) {
        const bad = /error/.test(a.type);
        add({ stage: 'hooks', kind: 'hook', label: `Hook ran: ${a.hookName || a.hookEvent || 'hook'}`, detail: a.command || '', status: bad ? 'error' : 'done', ms: a.durationMs, ts,
          text: cut(textOf(a.blockingError?.blockingError || a.content || a.stdout || a.stderr || '')) });
        const given = textOf(r.rendered).length;          // what the hook said to Claude, if anything
        size.context += given;
        if (given) (turn ? turn.events : pending).at(-1).chars = given;
        continue;
      }
      if (LOG_ONLY.has(a.type) || (r.rendered && !textOf(r.rendered).trim())) continue;
      const text = r.rendered ? textOf(r.rendered) : textOf(a.content ?? a.text ?? a.prompt ?? JSON.stringify(a));
      const [label, detail] = CONTEXT[a.type] || [a.type.replace(/_/g, ' '), 'Added by Claude Code.'];
      const files = a.type === 'instructions' ? (a.files || []).map(f => ({ path: f.path, how: 'loaded', kind: f.type, text: cut(textOf(f.content), 6000), chars: textOf(f.content).length }))
        : (a.filename || a.path) ? [{ path: a.filename || a.path, how: 'loaded' }] : [];
      size.context += text.length;
      add({ stage: 'context', kind: 'context', type: a.type, label, detail, text: cut(text), chars: text.length, ts, files, ...(a.skillCount ? { count: a.skillCount } : {}) });
    } else if (r.type === 'assistant') {
      const m = r.message || {}, ref = r.requestRef || m.id;
      const q = requests.get(ref) || newRequest(ref, ts, { model: m.model });
      const u = m.usage;
      q.firstReply ??= ts; q.lastReply = ts; q.status = r.isApiErrorMessage ? 'error' : 'done'; q.stop = m.stop_reason; q.model = m.model || q.model;
      if (u) q.usage = usageOf(u);
      for (const b of m.content || []) {
        const at = { round: q.round, ts };
        if (b.type === 'thinking' || b.type === 'redacted_thinking') {
          add({ ...at, stage: 'think', kind: 'thinking', label: 'Claude thought about it', ms: r.thinkingDurationMs, text: cut(b.thinking || 'The log doesn’t include the text of this thinking.') });
        } else if (b.type === 'text' && b.text?.trim()) {
          size.claude += b.text.length;
          const last = m.stop_reason !== 'tool_use';
          add({ ...at, stage: 'reply', kind: last ? 'reply' : 'note', label: last ? 'Reply to you' : 'Progress update to you', detail: b.text.replace(/\s+/g, ' ').slice(0, 200), text: cut(b.text, 12000), chars: b.text.length });
        } else if (b.type === 'tool_use' || b.type === 'server_tool_use') {
          const input = JSON.stringify(b.input ?? {}, null, 2);
          size.claude += input.length;
          tools.set(b.id, add({ ...at, id: b.id, stage: 'tools', kind: 'tool', tool: b.name, label: b.name, detail: toolLabel(b.name, b.input), input: cut(input), files: filesOf(b.name, b.input), status: 'running' }));
        }
      }
      if (turn && m.stop_reason && !['tool_use', 'pause_turn'].includes(m.stop_reason)) { turn.end = ts; turn.status = r.isApiErrorMessage ? 'error' : 'done'; }
      else if (turn && turn.status === 'done') turn.status = 'open';
    } else if (r.type === 'call-started') {
      const t = tools.get(r.toolUseId);
      if (t) t.started = ts;
    } else if (r.type === 'system') {
      if (r.subtype === 'compact_boundary') {
        Object.assign(size, { context: 0, prompts: 0, results: 0, claude: 0 });
        add({ stage: 'context', kind: 'compact', cleared: true, label: 'Conversation compacted', detail: 'Older messages were replaced by a summary to free up space.', ts });
      } else if (r.subtype === 'turn_duration' && turn) {
        turn.durationMs = r.durationMs;
        turn.end = Math.max(turn.end, ts);
        if (turn.status === 'open') turn.status = 'done';
      }
    }
  }

  mergeHooks(turns, tools, hookEvents, pending);
  // A turn the log never closed, but which another turn followed, is over.
  for (const t of turns.slice(0, -1)) if (t.status === 'open') { t.status = 'unfinished'; t.end = Math.max(...t.events.map(e => e.end || e.ts || 0)); }
  const final = turns.at(-1);
  if (finished && final?.status === 'open') { final.status = 'done'; final.end = Math.max(...final.events.map(e => e.end || e.ts || 0)); }   // subagents can end on a hand-back tool
  meter(turns);
  for (const t of turns) finish(t, agent);
  return { title, cwd, version, turns, pending, lastReq };
}

// Hook events add what the log can't show as it happens: permission waits, precise tool timing, why a file loaded.
function mergeHooks(turns, tools, events, pending) {
  for (const h of events) {
    const name = h.hook_event_name, t = tools.get(h.tool_use_id);
    if (h.agent_id && !/^Subagent/.test(name)) continue;
    if (t && name === 'PreToolUse') { t.started = Math.min(t.started || Infinity, h.ts); continue; }
    if (t && /^PostToolUse/.test(name)) { t.hookEnd = h.ts; if (t.status === 'running') t.status = name === 'PostToolUse' ? 'done' : 'error'; continue; }
    if (/^(Pre|Post)ToolUse/.test(name)) continue;
    const turn = turns.find(x => h.prompt_id && x.promptId === h.prompt_id) || turns.findLast(x => x.start <= h.ts + 1500);
    const e = { id: `h-${name}-${h.ts}`, ts: h.ts, live: true };
    if (name === 'UserPromptSubmit') Object.assign(e, { stage: 'hooks', kind: 'point', label: 'Prompt hooks ran', detail: 'Scripts set to run before your prompt goes any further.', point: name });
    else if (name === 'UserPromptExpansion') Object.assign(e, { stage: 'hooks', kind: 'point', label: 'Slash command expanded', detail: h.command_name || '' });
    else if (name === 'SessionStart') Object.assign(e, { stage: 'hooks', kind: 'point', label: 'Session started', detail: h.source || '', point: name });
    else if (name === 'InstructionsLoaded') {
      const same = turns.flatMap(x => x.events).concat(pending).flatMap(x => x.files || []).find(f => f.path === h.file_path && f.how === 'loaded' && !f.why);
      if (same) { same.why = h.load_reason; continue; }
      Object.assign(e, { stage: 'context', kind: 'context', label: 'Instruction file loaded', detail: h.load_reason?.replace(/_/g, ' '), files: [{ path: h.file_path, how: 'loaded', why: h.load_reason }] });
    } else if (name === 'PermissionRequest') {
      const open = turn?.events.findLast(x => x.kind === 'tool' && x.tool === h.tool_name && x.ts <= h.ts + 1500 && (!x.end || x.end >= h.ts));
      if (open) { open.asked = h.ts; continue; }
      Object.assign(e, { stage: 'tools', kind: 'permission', label: `Permission needed: ${h.tool_name}` });
    } else if (name === 'PermissionDenied') Object.assign(e, { stage: 'tools', kind: 'permission', label: `Permission denied: ${h.tool_name}`, status: 'error' });
    else if (name === 'StopFailure') Object.assign(e, { stage: 'done', kind: 'point', label: 'Stopped by an error', detail: h.error, status: 'error' });
    else if (name === 'Stop') { if (turn) { turn.stopHook = h.ts; if (turn.status === 'open' && !turn.events.some(x => x.ts > h.ts)) { turn.status = 'done'; turn.end = h.ts; } } continue; }
    else if (name === 'PreCompact') Object.assign(e, { stage: 'context', kind: 'compact', label: 'Compaction started', detail: h.trigger || '' });
    else continue;
    if (!turn) { pending.push(e); continue; }
    const before = turn.events.filter(x => x.kind === 'request' && x.ts <= h.ts).length;
    e.round = before + 1;
    const i = turn.events.findIndex(x => x.ts > h.ts);
    turn.events.splice(i < 0 ? turn.events.length : i, 0, e);
  }
}

// Adds to each event the size of the conversation at that point (ctx, in tokens) and what the step cost (in dollars),
// and to each request what was already there, what was added, and what Claude wrote.
// Totals for requests that got a response are exact. Everything between them is estimated from text length.
const NAMES = { system: 'System prompt', tools: 'Tool definitions' };
function meter(turns) {
  let ctx = 0, sent = 0, wrote = 0, perToken = 3.5, since = [], included = new Map();   // sent = tokens in the last request
  const include = (f, how, tokens) => { const k = f.path.replace(/\\/g, '/').toLowerCase(), x = included.get(k); included.set(k, { path: f.path, how, kind: f.kind || x?.kind, tokens: (x?.tokens || 0) + (tokens || 0), times: (x?.times || 0) + 1 }); };
  for (const t of turns) {
    const last = t.events.findLast(e => e.kind === 'request');
    for (const e of t.events) {
      if (e.kind === 'request') {
        const chars = Object.values(e.split).reduce((x, y) => x + y, 0), u = e.usage;
        if (u) {
          const input = u.fresh + u.cached + u.saved, p = partsOf(e.model, u);
          if (input && e.split.system) perToken = Math.min(8, Math.max(1.5, chars / input));
          e.ctx = input; e.cost = p && p.total; e.bill = p;
          if (input) {
            const first = !sent, items = first ? ['system', 'tools'].filter(k => e.split[k]).map(k => ({ label: NAMES[k], group: k, tokens: e.split[k] / perToken })) : wrote ? [{ label: 'Claude’s last output', group: 'claude', tokens: wrote }] : [];
            for (const x of since) items.push({ label: x.label, id: x.id, group: x.group, tokens: x.chars / perToken });
            const added = first ? input : input > sent ? input - sent : Math.min(input, u.fresh + u.saved);
            const sum = items.reduce((x, y) => x + y.tokens, 0);
            for (const x of items) x.tokens = Math.round(sum ? x.tokens * added / sum : 0);
            const now = u.fresh + u.saved, atWrite = Math.min(added, now), addedCost = p && (now ? p.write * atWrite / now : 0) + (u.cached ? p.read * (added - atWrite) / u.cached : 0);
            e.made = { first, earlier: { tokens: input - added, cost: p && Math.max(0, p.read + p.write - addedCost), resaved: Math.max(0, now - atWrite) }, added: { tokens: added, cost: addedCost, items }, output: { tokens: u.output, cost: p && p.output }, total: p && p.total };
            ctx = input + u.output; sent = input; wrote = u.output; since = [];
          }
        } else {
          e.est = true;
          ctx = e.ctx = Math.round(Math.max(ctx, e.split.system ? chars / perToken : 0));
          if (e === last && t.status === 'open') { const cached = Math.min(sent, ctx); e.cost = costOf(e.model, { fresh: 0, cached, saved: ctx - cached, output: 0 }); }
        }
        continue;
      }
      if (e.cleared) { ctx = 0; sent = 0; wrote = 0; since = []; included = new Map(); }
      if (e.chars && ['prompt', 'context', 'skill', 'compact', 'tool', 'hook'].includes(e.kind)) {
        const chars = e.chars + (e.images || 0) * 1500 * perToken;      // a picture is roughly 1,500 tokens
        ctx += chars / perToken; e.est = true; e.size = Math.round(chars / perToken);
        e.group = e.kind === 'tool' ? 'results' : e.kind === 'prompt' ? 'prompts' : 'context';
        since.push({ id: e.id, chars, group: e.group, label: e.kind === 'tool' ? `Result: ${e.agent?.type || e.tool}${e.detail ? ' · ' + e.detail.slice(0, 60) : ''}` : e.kind === 'prompt' ? 'Your prompt' : e.label });
      }
      for (const f of e.files || []) {
        if (f.chars) f.tokens = Math.round(f.chars / perToken);
        if (f.how === 'loaded') include(f, e.kind === 'skill' ? 'skill' : 'loaded', f.tokens ?? e.size);
        else if (f.how === 'read' && e.status === 'done') include(f, 'read', e.size);
      }
      e.ctx = Math.round(ctx);
    }
    t.included = [...included.values()];
  }
}

function finish(t, agent) {
  const files = new Map();
  let prevInput = 0;
  const s = t.stats = { requests: 0, tools: 0, output: 0, input: 0, cached: 0, cost: 0, unpriced: 0 };
  for (const e of t.events) {
    if (e.kind === 'request') {
      s.requests++;
      if (e.cost === null) s.unpriced++; else s.cost += e.cost || 0;
      if (e.usage) {
        const u = e.usage;
        e.input = u.fresh + u.cached + u.saved;
        e.added = prevInput ? Math.max(0, e.input - prevInput) : undefined;
        prevInput = e.input;
        const sum = Object.values(e.split).reduce((a, b) => a + b, 0);
        // Exact total from the API, shared out by text length.
        e.split = sum && e.split.system ? Object.fromEntries(Object.entries(e.split).map(([k, v]) => [k, Math.round(e.input * v / sum)])) : null;
        s.output += u.output; s.input = e.input; s.cached += u.cached;
      } else e.split = null;
    }
    if (e.kind === 'tool') {
      s.tools++;
      const end = e.end || e.hookEnd, start = e.started || e.ts;
      if (end) e.ms = Math.max(0, end - start);
    }
    for (const f of e.files || []) {
      const k = f.path.replace(/\\/g, '/').toLowerCase(), x = files.get(k) || { path: f.path, hows: {}, first: e.id };
      x.hows[f.how] = (x.hows[f.how] || 0) + 1;
      files.set(k, x);
    }
  }
  t.files = [...files.values()];
  if (t.status !== 'open') {
    if (t.status === 'done') t.events.push({ id: 'done-' + t.n, stage: 'done', kind: 'done', label: 'Turn finished', detail: agent ? 'The subagent’s report goes back to the main conversation.' : 'Control is back with you.', ts: t.end, round: t.events.at(-1)?.round || 1 });
    t.durationMs ??= Math.max(0, t.end - t.start);
  }
  t.now = nowOf(t);
}

// What is happening right now in an unfinished turn.
function nowOf(t) {
  if (t.status !== 'open') return { stage: 'done', text: { done: 'Finished', interrupted: 'Interrupted', error: 'Stopped by an error', unfinished: 'Ended without a final reply' }[t.status] };
  const busy = t.events.filter(e => e.kind === 'tool' && e.status === 'running');
  const ask = busy.find(e => e.asked);
  if (ask) return { stage: 'tools', text: `Waiting for permission: ${ask.tool}` };
  if (busy.length) return { stage: 'tools', text: `Running ${busy.map(e => e.tool).join(', ')}` };
  const q = t.events.findLast(e => e.kind === 'request');
  if (!q) return { stage: 'context', text: 'Gathering context' };
  if (q.status === 'waiting') return { stage: 'request', text: 'Waiting for Claude to respond' };
  return { stage: 'context', text: 'Preparing the next request' };
}

module.exports = { derive, slim, guessFiles, imagesOf };
