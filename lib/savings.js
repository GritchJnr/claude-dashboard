// Looks for tokens and money that could be saved, using fixed rules on the session logs. It never calls Claude.
// Findings are worked out separately and can overlap, so they must not be added together.
const { costOf } = require('./cost');
const KEEP = 2000, LONG = 150e3, AIM = 100e3, MIN = 60e3;          // tokens a result may reasonably take; when a conversation is long; what to aim for
const SHELL = /^(Bash|PowerShell|BashOutput|TaskOutput|Monitor)$/, DEAR = /opus|fable|mythos/;
const each = (n, d) => (d ? n / d : 0);

// What one token costs in this conversation from a moment on: saved once, then read again by each later request until the conversation is compacted.
function meterOf(reqs, clears) {
  const read = reqs.map(q => each(q.bill?.read || 0, q.usage.cached)), write = reqs.map(q => each(q.bill?.write || 0, q.usage.saved + q.usage.fresh)), sum = [0];
  for (const r of read) sum.push(sum.at(-1) + r);
  return { read, write, from(ts) {
    const i = reqs.findIndex(q => q.ts >= ts); if (i < 0) return 0;
    const clear = clears.find(c => c > ts) ?? Infinity; let end = reqs.findIndex(q => q.ts > clear); if (end < 0) end = reqs.length;
    return i >= end ? 0 : write[i] + sum[end] - sum[i + 1];
  } };
}
// Plugins named in a list of skills or subagents ("- plugin:skill: what it does"), with how much of the list each takes up.
function pluginsIn(text) {
  const out = new Map(); let at = '';
  for (const l of String(text).split('\n')) { const m = l.match(/^- ([\w-]+):[\w-]+(?::[\w-]+)?: /); if (m) at = m[1]; else if (/^- /.test(l)) at = ''; if (at) out.set(at, (out.get(at) || 0) + l.length + 1); }
  return out;
}

// convs: [{ session, agent, about, title, turns, lists: [{ ts, text }] }]
function analyse(convs, since = 0, until = Infinity, all = false) {
  const inside = t => t >= since && t < until;
  const F = {}, total = { cost: 0, requests: 0, prompts: 0, sent: 0, sessions: new Set(), read: 0, write: 0, output: 0 }, seen = new Set(), servers = new Map(), plugins = new Map(), usedPlugins = new Set();
  const note = (kind, saving, tokens, item) => { if (!(saving > 0)) return; const f = F[kind] ??= { kind, saving: 0, tokens: 0, count: 0, items: [] }; f.saving += saving; f.tokens += tokens; f.count++; f.items.push({ ...item, saving, tokens: Math.round(tokens) }); };
  for (const c of convs) {
    const events = c.turns.flatMap(t => t.events.map(e => ({ e, t }))).sort((a, b) => a.e.ts - b.e.ts), clears = events.filter(x => x.e.cleared).map(x => x.e.ts);
    // A resumed session repeats earlier records, so each request and tool call counts once.
    const fresh = events.filter(({ e }) => { if (!['request', 'tool'].includes(e.kind)) return true; if (seen.has(e.id)) return false; seen.add(e.id); return true; });
    const rq = fresh.filter(({ e }) => e.kind === 'request' && e.usage && e.bill && inside(e.ts)), reqs = rq.map(x => x.e), m = meterOf(reqs, clears);
    const at = (x, label) => ({ session: c.session, agent: c.agent || '', title: c.title, turn: x.t.n, step: x.e.id, label });
    for (const { e } of fresh) {
      const p = e.tool === 'Skill' ? String(e.detail).split(':')[0] : e.kind === 'skill' ? e.label.replace('Skill loaded: ', '').split(':')[0] : ''; if (p && inside(e.ts)) usedPlugins.add(p);
    }
    for (const t of c.turns) if (inside(t.start)) { if (!c.agent && t.kind === 'human' && !seen.has(t.id)) { seen.add(t.id); total.prompts++; } const p = t.title.match(/^\/([\w-]+):/); if (p) usedPlugins.add(p[1]); }
    if (c.about?.includes(':')) usedPlugins.add(c.about.split(':')[0]);
    if (!reqs.length) continue;
    total.sessions.add(c.session);

    // Requests: the bill, breaks, a lost cache, and long conversations.
    let over = 0, overTok = 0, longest = null, own = 0, cheaper = 0;
    rq.forEach((x, i) => {
      const e = x.e, prev = reqs[i - 1], u = e.usage; own += e.bill.total;
      total.requests++; total.sent += e.input; total.cost += e.bill.total; total.read += e.bill.read; total.write += e.bill.write; total.output += e.bill.output;
      const again = e.made?.earlier?.resaved || 0;
      if (prev && again > 5000 && !clears.some(t => t > prev.ts && t <= e.ts)) {
        const gap = e.ts - (prev.lastReply || prev.ts), lasts = prev.usage.saved5 ? 5 * MIN : 60 * MIN, extra = again * Math.max(0, m.write[i] - (m.read[i] || m.read[i - 1] || 0));
        if (gap > lasts) note('breaks', extra, again, at(x, `Back after ${gap < 120 * MIN ? Math.round(gap / MIN) + ' minutes' : gap < 48 * 60 * MIN ? Math.round(gap / 60 / MIN) + ' hours' : Math.round(gap / 1440 / MIN) + ' days'}`));
        else note('lost', extra, again, at(x, prev.model !== e.model ? `Changed model to ${e.model}` : 'Saved again during a session'));
      }
      if (e.input > LONG) { over += (e.input - AIM) * m.read[i]; overTok += e.input - AIM; if (!longest || e.input > longest.e.input) longest = x; }
      if (c.agent && DEAR.test(e.model)) { const alt = costOf('claude-sonnet-5-6', u); if (alt != null) cheaper += Math.max(0, e.bill.total - alt); }
      // Definitions of connected tools go with every request.
      const chars = (e.tools || []).reduce((a, q) => a + q.chars, 0), per = u.cached ? m.read[i] : m.write[i];
      if (chars && e.split) for (const q of e.tools) { const s = q.name.match(/^mcp__(.+?)__/)?.[1]; if (!s) continue; const k = s + '|' + c.session + '|' + (c.agent || ''), v = servers.get(k) || { name: s, cost: 0, tokens: 0, used: false, x: at(x, '') }, n = e.split.tools * q.chars / chars; v.cost += n * per; v.tokens += n; servers.set(k, v); }
    });
    if (longest) note('long', over, overTok, at(longest, `Grew to ${Math.round(longest.e.input / 1000)}k tokens`));
    if (cheaper) note('agents', cheaper, 0, at(rq[0], c.about || 'Subagent'));

    // Results and files that stay in the conversation.
    const reads = new Map();
    for (const x of fresh) {
      const e = x.e; if (!inside(e.ts)) continue;
      if (e.kind === 'context' && e.type === 'instructions' && e.size > KEEP) note('guide', (e.size - KEEP) * m.from(e.ts), e.size, at(x, (e.files || []).slice().sort((a, b) => b.chars - a.chars).slice(0, 2).map(f => f.path.split(/[\\/]/).pop()).join(', ') || 'Instruction files'));
      if (e.kind === 'compact') reads.clear();
      if (e.kind !== 'tool') continue;
      const s = e.tool.match(/^mcp__(.+?)__/)?.[1]; if (s) for (const [k, v] of servers) if (k === s + '|' + c.session + '|' + (c.agent || '')) v.used = true;
      const file = e.files?.[0]?.path, when = e.end || e.ts;
      if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(e.tool)) for (const k of reads.keys()) if (reads.get(k) === file) reads.delete(k);
      if (!e.size) continue;
      if (e.tool === 'Read' && e.status === 'done') { if (reads.has(e.input)) { note('repeat', e.size * m.from(when), e.size, at(x, e.detail)); continue; } reads.set(e.input, file); }
      if (e.size > KEEP) note(SHELL.test(e.tool) ? 'output' : e.tool === 'Read' ? 'files' : 'results', (e.size - KEEP) * m.from(when), e.size, at(x, e.detail || e.tool));
    }
    for (const l of c.lists || []) if (inside(l.ts)) for (const [name, chars] of pluginsIn(l.text)) { const v = plugins.get(name) || { name, cost: 0, tokens: 0, n: 0 }, n = chars / (l.per || 3.6); v.cost += n * m.from(l.ts); v.tokens += n; v.n++; plugins.set(name, v); }
  }
  const idle = new Map();
  for (const v of servers.values()) if (!v.used) { const s = idle.get(v.name) || { name: v.name, cost: 0, tokens: 0, n: 0 }; s.cost += v.cost; s.tokens += v.tokens; s.n++; idle.set(v.name, s); }
  for (const v of idle.values()) note('tools', v.cost, v.tokens, { label: v.name.replace(/^(claude_ai_|plugin_[^_]+_)/, '').replace(/[-_]/g, ' '), times: v.n });
  for (const v of plugins.values()) if (!usedPlugins.has(v.name)) note('plugins', v.cost, v.tokens, { label: v.name, times: v.n });
  const findings = Object.values(F).filter(f => all || f.saving >= Math.max(0.01, total.cost * 0.003)).sort((a, b) => b.saving - a.saving);
  for (const f of findings) { f.items.sort((a, b) => b.saving - a.saving); f.items = f.items.slice(0, 8); f.tokens = Math.round(f.tokens); }
  return { ...total, sessions: total.sessions.size, findings };
}
// The same length of time on each side of a change. Costs are per prompt, because the amount of work differs.
function compare(convs, change, now = Date.now(), most = 30 * 864e5) {
  const span = Math.min(most, now - change), side = (a, b) => { const r = analyse(convs, a, b, true), per = v => (r.prompts ? v / r.prompts : 0);
    return { prompts: r.prompts, requests: r.requests, cost: r.cost, perPrompt: per(r.cost), steps: per(r.requests), size: r.requests ? r.sent / r.requests : 0, kinds: Object.fromEntries(r.findings.map(f => [f.kind, per(f.saving)])) }; };
  return { change, span, before: side(change - span, change), after: side(change, change + span) };
}
module.exports = { analyse, compare, pluginsIn };
