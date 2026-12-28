// What every open Claude Code session is doing now, as traffic between places.
const base = p => String(p).split(/[\\/]/).filter(Boolean).pop() || '';
const host = u => { try { return new URL(u).host; } catch { return ''; } };
const VERB = { Read: 'Reading', Edit: 'Editing', MultiEdit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing', Grep: 'Searching', Glob: 'Finding files', Skill: 'Loading a skill' };
// Where a step's traffic goes: which place, and a few words about it.
function placeOf(e) {
  if (e.kind === 'request') return { to: 'claude', text: e.status === 'waiting' ? 'Working on a request' : 'Answered a request' };
  if (e.stage === 'hooks') return { to: 'hooks', text: e.label };
  if (e.kind === 'prompt') return { to: 'you', text: 'Prompt sent', out: true };
  if (e.kind === 'reply' || e.kind === 'note') return { to: 'you', text: e.kind === 'reply' ? 'Reply' : 'Progress update' };
  if (e.kind !== 'tool') return e.stage === 'context' && e.files?.length ? { to: 'files', text: `Loading ${base(e.files[0].path)}` } : null;
  const t = e.tool || '', m = t.match(/^mcp__(.+?)__(.+)$/);
  if (m) return { to: 'mcp', server: m[1], text: m[2].replace(/[_-]+/g, ' ') };
  if (VERB[t]) return { to: 'files', text: [VERB[t], e.files?.[0] && base(e.files[0].path)].filter(Boolean).join(' ') };
  if (/^(Bash|PowerShell|Monitor|TaskOutput)$/.test(t)) return { to: 'shell', text: `Running ${t === 'Bash' || t === 'PowerShell' ? 'a ' + t + ' command' : 'a background task'}` };
  if (t === 'WebFetch') return { to: 'web', text: 'Fetching ' + (host(e.detail) || 'a page') };
  if (t === 'WebSearch') return { to: 'search', text: 'Searching the web' };
  if (e.agent || /^(Agent|Task)$/.test(t)) return { to: 'agent', text: 'Subagent working' };
  return null;
}
const endOf = e => (e.kind === 'request' ? e.lastReply || e.ts : (e.started || e.ts) + (e.ms || 0));
// What a step was about, for the map's panel.
function about(e) {
  let cmd = ''; try { cmd = JSON.parse(e.input).command || ''; } catch { /* cut short, or not a command */ }
  const text = e.kind === 'request' ? e.model || '' : String(e.detail || '');
  return { ts: e.kind === 'tool' ? e.started || e.ts : e.ts, ms: e.kind === 'request' ? (e.lastReply ? e.lastReply - e.ts : undefined) : e.ms, detail: text.slice(0, 240), cmd: String(cmd).slice(0, 400), tokens: e.size ?? e.added, bad: e.status === 'error' };
}
// The newest finished steps in each place, looking back through the whole session.
function history(turns, each = 12) {
  const out = [], n = {};
  for (const t of [...turns].reverse()) for (const e of [...t.events].reverse()) {
    if (e.status === 'running' || e.status === 'waiting') continue;
    const p = placeOf(e), key = p && p.to + (p.server || '');
    if (p && (n[key] = (n[key] || 0) + 1) <= each) out.push({ id: e.id, turn: t.n, ...p, ...about(e) });
  }
  return out;
}
// Steps under way, and those that finished in the last few seconds (most take less time than the page's next look).
function traffic(turn, live, now, prefix = '') {
  const active = [], recent = [];
  for (const e of turn?.events || []) {
    const going = live && (e.kind === 'request' ? e.status === 'waiting' : e.kind === 'tool' && e.status === 'running');
    if (!going && now - endOf(e) > 6000) continue;
    const p = placeOf(e);
    if (p) (going ? active : recent).push({ id: prefix + e.id, ...(prefix ? { sub: true } : { turn: turn.n }), ...p, ...(going ? about(e) : {}), ...(going && e.asked ? { asked: true, text: 'Needs your permission' } : {}) });
  }
  return { active, recent: recent.slice(-25) };
}
module.exports = { placeOf, traffic, history };
