// Talks to Claude from the page, by running the Claude Code already on this computer with its own login and settings.
// It asks the person before anything that needs permission. There is deliberately no way to skip that.
const { spawn } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const MODES = { ask: 'manual', plan: 'plan', edits: 'acceptEdits' }, MODELS = ['', 'haiku', 'sonnet', 'opus'], WIN = process.platform === 'win32';
const MOST = 2, IDLE = 10 * 60e3;            // each chat is a running program, so few are kept, and quiet ones are closed
const chats = new Map(), ended = new Set();   // ended: sessions whose chat has closed, so a fresh log doesn't make them look open

// A double-clicked start.cmd doesn't always get the same PATH as a terminal, so the usual install folders are checked too.
function program(home = os.homedir(), PATH = process.env.PATH || '') {
  const usual = [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), ...(WIN ? [path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin')])];
  for (const d of [...PATH.split(path.delimiter).filter(Boolean), ...usual]) for (const f of WIN ? ['claude.exe', 'node_modules/@anthropic-ai/claude-code/bin/claude.exe'] : ['claude']) {
    const p = path.join(d, f); try { if (fs.statSync(p).isFile()) return [p]; } catch { /* not here */ }
  }
  return null;
}
const short = (v, n = 1500) => { const s = String(v ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; };
const about = i => short(i?.command || i?.file_path || i?.notebook_path || i?.url || i?.query || i?.pattern || i?.description || i?.skill || '', 600);

class Chat {
  constructor({ cwd, session, fork, model, mode, command }) {
    Object.assign(this, { id: crypto.randomUUID(), session: fork ? '' : session || '', cwd, busy: false, asks: new Map(), log: [], listeners: new Set(), spent: 0, n: 0, buf: '', err: '' });
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', MODES[mode] || MODES.ask];
    if (model) args.push('--model', model);
    if (session) args.push('--resume', session, ...(fork ? ['--fork-session'] : []));
    const env = { ...process.env }; for (const k of Object.keys(env)) if (/^CLAUDE(CODE$|_CODE_(CHILD|SESSION|MESSAGING|ENTRYPOINT|EXECPATH|STARTER)|_PID$|_EFFORT$)/.test(k)) delete env[k];
    if (env.LIFECYCLE_BACKGROUND) { delete env.PORT; delete env.LIFECYCLE_BACKGROUND; delete env.LIFECYCLE_PLUGIN; delete env.LIFECYCLE_DATA; }   // the dashboard's own, not for programs Claude starts
    this.proc = spawn(command[0], [...command.slice(1), ...args], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdin.on('error', () => {}); this.proc.stdout.setEncoding('utf8'); this.proc.stderr.setEncoding('utf8');
    this.proc.stdout.on('data', d => { this.buf += d; let i; while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1); let o; try { o = JSON.parse(l); } catch { continue; } this.take(o); } });
    this.proc.stderr.on('data', d => { this.err = short(this.err + d, 1000); });
    this.proc.on('error', e => this.end(e.message)); this.proc.on('close', code => this.end(code ? this.err.trim() || `Claude Code stopped (code ${code}).` : ''));
    this.write({ type: 'control_request', request_id: 'start', request: { subtype: 'initialize' } }); this.rest();
  }
  write(o) { if (!this.over) this.proc.stdin.write(JSON.stringify(o) + '\n'); }
  tell(e, keep = true) { e.n = ++this.n; if (keep) { this.log.push(e); if (this.log.length > 600) this.log.shift(); } for (const f of this.listeners) f(e); }
  rest() { clearTimeout(this.timer); this.timer = setTimeout(() => (this.busy ? this.rest() : this.close('Closed after 10 quiet minutes. Send a message to carry on.')), IDLE); this.timer.unref?.(); }
  say(text) { this.busy = true; this.rest(); this.tell({ t: 'user', text }); this.write({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: this.session }); }
  answer(id, { allow, answers, why }) {
    const q = this.asks.get(id); if (!q) return false;
    this.asks.delete(id); this.rest();
    const input = answers && q.tool_name === 'AskUserQuestion' ? { ...q.input, answers } : q.input;
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: id, response: allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: why ? `The person said no: ${why}` : 'The person said no.' } } });
    this.tell({ t: 'answered', id, allow: !!allow }); return true;
  }
  stop() { this.stopped = true; for (const id of [...this.asks.keys()]) this.answer(id, { allow: false, why: 'they stopped this reply' }); this.write({ type: 'control_request', request_id: 'stop-' + this.n, request: { subtype: 'interrupt' } }); }
  close(why = '') { this.reason = why; this.proc.stdin.end(); setTimeout(() => { if (!this.over) this.proc.kill(); }, 4000).unref?.(); }
  end(problem) { if (this.over) return; this.over = true; this.busy = false; if (this.session) ended.add(this.session); clearTimeout(this.timer); this.asks.clear(); this.tell({ t: 'end', text: this.reason || problem || '', bad: !this.reason && !!problem }); setTimeout(() => chats.delete(this.id), 60e3).unref?.(); }
  // Turns what Claude Code prints into the few things the page shows.
  take(o) {
    if (o.type === 'control_request' && o.request?.subtype === 'can_use_tool') {
      const r = o.request; this.asks.set(o.request_id, r);
      const i = r.input || {}, known = ['command', 'file_path', 'content', 'old_string', 'new_string', 'plan', 'url'], rest = Object.fromEntries(Object.entries(i).filter(([k]) => !known.includes(k)));
      // Nothing here is shortened: the person has to see all of what they are agreeing to.
      return this.tell({ t: 'ask', id: o.request_id, tool: r.tool_name, detail: [i.command, i.file_path, i.url].filter(Boolean).join('\n'), text: i.plan || i.content || i.new_string || '', old: i.old_string || '', rest: Object.keys(rest).length ? JSON.stringify(rest, null, 2) : '', questions: r.tool_name === 'AskUserQuestion' ? r.input?.questions : undefined });
    }
    if (o.type === 'control_request') return this.write({ type: 'control_response', response: { subtype: 'error', request_id: o.request_id, error: 'Not supported here' } });
    if (o.type === 'control_cancel_request') { if (this.asks.delete(o.request_id)) this.tell({ t: 'answered', id: o.request_id, allow: false }); return; }
    if (o.type === 'system' && o.subtype === 'init') { if (this.session !== o.session_id || !this.known) { this.known = true; this.session = o.session_id; this.tell({ t: 'start', session: o.session_id, model: o.model }); } return; }
    if (o.parent_tool_use_id) return;                      // a subagent's own steps are in the journey
    if (o.type === 'stream_event') { const d = o.event?.delta; if (d?.type === 'text_delta') this.tell({ t: 'delta', text: d.text }, false); return; }
    if (o.type === 'assistant') for (const b of o.message?.content || []) {
      if (b.type === 'text' && b.text?.trim()) this.tell({ t: 'text', text: b.text });
      else if (b.type === 'tool_use' && b.name !== 'AskUserQuestion') this.tell({ t: 'tool', id: b.id, tool: b.name, detail: short(b.input?.description || about(b.input), 200) });
    }
    if (o.type === 'user' && Array.isArray(o.message?.content)) for (const b of o.message.content) if (b.type === 'tool_result') this.tell({ t: 'result', id: b.tool_use_id, bad: !!b.is_error });
    if (o.type === 'result') {
      const cost = Math.max(0, (o.total_cost_usd || 0) - this.spent); this.spent = o.total_cost_usd || this.spent; this.busy = false; this.rest();
      this.tell({ t: 'done', cost, ms: o.duration_ms, stopped: !!this.stopped, problem: o.is_error && !this.stopped ? short(o.result || o.subtype, 500) : '' }); this.stopped = false;
    }
  }
}
function start(o) {
  const command = o.command || program(); if (!command) throw Error('Claude Code wasn’t found on this computer.');
  const open = [...chats.values()].filter(c => !c.over);
  if (open.length >= MOST) { const idle = open.find(c => !c.busy); if (!idle) throw Error('Two chats are already working. Wait for one to finish, or stop it.'); idle.close('Closed to make room for another chat.'); }
  const c = new Chat({ ...o, command }); chats.set(c.id, c); return c;
}
const get = id => chats.get(id), closeAll = () => { for (const c of chats.values()) if (!c.over) c.proc.kill(); };
// The open sessions, with the ones started from this page named as such and listed first.
function withChats(running) {
  const mine = [...chats.values()].filter(c => !c.over && c.session), is = (c, r) => r.pid === c.proc.pid || r.id === c.session;
  return [...mine.map(c => ({ ...running.find(r => is(c, r)), id: c.session, pid: c.proc.pid, cwd: c.cwd, folder: path.basename(c.cwd) || c.cwd, app: 'Dashboard chat', shell: '' })), ...running.filter(r => !mine.some(c => is(c, r)))];
}
module.exports = { start, get, closeAll, active: () => [...chats.values()].some(c => !c.over), withChats, hasEnded: id => ended.has(id), program, MODES, MODELS };
