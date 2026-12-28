// node savings.js [days]   where tokens and money could be saved, from the logs on this computer.
// node savings.js --change=2027-01-15   compares the time since a change with the same length of time before it.
// The dashboard runs it with --json, apart from the server so the page stays quick.
const { sessions, load, records } = require('./server'), { analyse, compare } = require('./lib/savings');
const days = Math.min(365, Math.max(1, Number(process.argv.slice(2).find(a => /^\d+$/.test(a))) || 30)), arg = process.argv.find(a => a.startsWith('--change='))?.slice(9), change = arg ? (/^\d{9,}$/.test(arg) ? Number(arg) : Date.parse(arg + 'T00:00')) : 0;
if (arg && !(change > 0 && change < Date.now())) { console.error('The date must be in the past, like 2027-01-15.'); process.exit(1); }
const since = change ? change - Math.min(30 * 864e5, Date.now() - change) : Date.now() - days * 864e5;
const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.map(textOf).join('\n') : c?.text ?? (c?.content !== undefined ? textOf(c.content) : ''));
const convs = [];
for (const x of sessions()) {
  if (x.s.mtimeMs < since) continue;
  try {
    const d = load(x), lists = records(x.file).filter(r => r.type === 'attachment' && /^(skill_listing|agent_listing_delta)$/.test(r.attachment?.type) && r.rendered).map(r => ({ ts: Date.parse(r.timestamp), text: textOf(r.rendered) }));
    convs.push({ session: x.id, title: d.title || 'Untitled session', turns: d.turns, lists });
    for (const a of d.meta) { const s = load(x, a.id); if (s) convs.push({ session: x.id, agent: a.id, about: a.agentType || '', title: d.title || 'Untitled session', turns: s.turns }); }
  } catch (e) { console.error(`Skipped a session: ${e.message}`); }
}
const out = change ? compare(convs, change) : { days, at: Date.now(), ...analyse(convs, since) };
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out));
else if (change) {
  const { before: b, after: a } = out, line = (n, x, y, f) => console.log(`${n.padEnd(28)} ${f(x).padStart(10)} ${f(y).padStart(10)}`), usd = v => '$' + v.toFixed(3);
  console.log(`${''.padEnd(28)} ${'Before'.padStart(10)} ${'After'.padStart(10)}`); line('Prompts', b.prompts, a.prompts, String); line('Cost per prompt', b.perPrompt, a.perPrompt, usd); line('Tokens sent per request', b.size, a.size, v => Math.round(v / 1000) + 'k');
  for (const k of new Set([...Object.keys(b.kinds), ...Object.keys(a.kinds)])) line(k + ', per prompt', b.kinds[k] || 0, a.kinds[k] || 0, usd);
} else {
  console.log(`Last ${days} days: $${out.cost.toFixed(2)} at API prices, ${out.requests} requests, ${out.sessions} sessions\n`);
  for (const f of out.findings) console.log(`${('up to $' + f.saving.toFixed(2)).padEnd(14)} ${f.kind.padEnd(9)} ${f.count} found, ${Math.round(f.tokens / 1000)}k tokens. Biggest: ${String(f.items[0].label).slice(0, 70)}`);
  console.log('\nThese overlap, so don’t add them together. See the dashboard for what to do about each.');
}
