// node savings.js [days]   where tokens and money could be saved, from the logs on this computer.
// The dashboard runs it with --json, apart from the server so the page stays quick.
const { sessions, load, records } = require('./server'), { analyse } = require('./lib/savings');
const days = Math.min(365, Math.max(1, Number(process.argv.slice(2).find(a => /^\d+$/.test(a))) || 30)), since = Date.now() - days * 864e5;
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
const out = { days, at: Date.now(), ...analyse(convs, since) };
if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out));
else {
  console.log(`Last ${days} days: $${out.cost.toFixed(2)} at API prices, ${out.requests} requests, ${out.sessions} sessions\n`);
  for (const f of out.findings) console.log(`${('up to $' + f.saving.toFixed(2)).padEnd(14)} ${f.kind.padEnd(9)} ${f.count} found, ${Math.round(f.tokens / 1000)}k tokens. Biggest: ${String(f.items[0].label).slice(0, 70)}`);
  console.log('\nThese overlap, so don’t add them together. See the dashboard for what to do about each.');
}
