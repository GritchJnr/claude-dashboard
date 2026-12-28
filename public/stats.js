'use strict';
// The stats screen: this session's totals, and your usage across every session on this computer.
const tile = (v, label, note) => h('div', { class: 'tile' }, h('b', {}, v), label, note && h('small', {}, note));
const hbar = (name, value, max, text, click) => { const i = h('i'); i.style.width = 100 * value / (max || 1) + '%'; return h(click ? 'button' : 'div', { class: 'hb', title: name, onclick: click }, h('span', {}, name), h('span', { class: 'hbar' }, i), h('span', { class: 'num' }, text)); };
const until = t => { const m = Math.max(0, Math.round((t - Date.now()) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.round(m / 1440)} days`; };

function limitMeters(l) {
  const one = (x, name) => { if (!x) return null; const i = h('i'); i.style.width = Math.min(100, x.used) + '%'; return h('div', {}, h('div', { class: 'jl' }, h('span', { class: 'jt' }, name), h('b', { class: 'num' }, Math.round(x.used) + '%')), h('div', { class: 'meterbar', role: 'img', 'aria-label': `${name}: ${Math.round(x.used)}% used` }, i), h('p', { class: 'jm' }, x.resets ? `Resets in ${until(x.resets)}` : '')); };
  if (!l?.five_hour && !l?.seven_day) return h('p', { class: 'hint' }, l ? 'No current figures. They update when you next use Claude Code.' : 'Not connected yet. Claude Code shares these percentages only with a status line. To add one, ' + (Rig.d?.dashboard.plugin ? 'type /dashboard limits in Claude Code.' : 'run: node install-hooks.js --usage'));
  return h('div', {}, one(l.five_hour, '5-hour limit'), one(l.seven_day, 'Weekly limit'), h('p', { class: 'jm' }, `From Claude Code, ${new Date(l.at).toLocaleTimeString()}`));
}
async function showStats() {
  const box = $('stats'), top = (...kids) => h('div', { class: 'sthead' }, h('h2', {}, '📊 Session stats'), h('div', { class: 'jl' }, ...kids, h('button', { onclick: () => box.close() }, '✕ Close')));
  if (!S.session) return;
  if (!box.open) { box.replaceChildren(top(), h('p', { class: 'stbody' }, 'Adding it up…')); box.showModal(); }
  let d;
  try { d = await get('/api/stats?session=' + encodeURIComponent(S.session)); } catch (e) { return box.replaceChildren(top(), h('p', { class: 'stbody bad' }, e.message)); }
  const T = d.tokens, sent = T.cached + T.saved + T.fresh, C = d.cost, u = d.usage, bg = extra(C.total);
  const saved = [['Earlier text, read from cache', T.cached, C.read], ['New text, sent and saved', T.saved + T.fresh, C.write], ['Written by Claude', T.output, C.output]];
  const cheap = d.perPrompt.slice().sort((a, b) => b.cost - a.cost), tools = Object.entries(d.toolNames).sort((a, b) => b[1] - a[1]), models = Object.entries(d.models).sort((a, b) => b[1].cost - a[1].cost);
  const go = n => { box.close(); if (inWhole()) { const i = J.list.findIndex(s => s.turn.n === n); if (i >= 0) return travel(i); } setFollow(false); open(S.session, { turn: n }); };
  // One bar for every day in the window, including days with no use.
  const days = []; for (let i = 29; i >= 0; i--) { const x = new Date(); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - i); const key = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; days.push([x, ...(u.days?.[key] || [0, 0])]); }
  const peak = Math.max(...days.map(x => x[1]), 0.000001), day = x => x.toLocaleDateString([], { day: 'numeric', month: 'short' });
  const win = (name, x) => h('tr', {}, h('td', {}, name), h('td', { class: 'num' }, x ? k(x[1]) : '–'), h('td', { class: 'num' }, x ? money(x[0]) : '–'));
  box.replaceChildren(top(h('button', { onclick: showStats }, '↻ Refresh')), h('div', { class: 'stbody' },
    h('p', { class: 'soft' }, `${d.title || 'Untitled session'} · started ${d.start ? new Date(d.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '–'}`),
    h('div', { class: 'tiles' },
      tile(money(C.total), M.mode === 'plan' ? 'share of subscription' : 'at API prices', bg == null ? '' : `+ ~${money(bg)} background, a rough guess`),
      tile(k(sent), 'tokens sent to Claude', `${sent ? Math.floor(100 * T.cached / sent) : 0}% of them from cache`), tile(k(T.output), 'tokens written by Claude', T.thinking ? `${k(T.thinking)} were thinking` : ''),
      tile(nf(d.prompts), d.prompts === 1 ? 'prompt from you' : 'prompts from you', d.turns > d.prompts ? `+ ${nf(d.turns - d.prompts)} started by background results` : ''), tile(nf(d.requests), 'requests to Claude'), tile(nf(d.tools), 'tool calls', `${nf(d.files)} files opened or loaded`),
      tile(dur(d.working), 'spent working', 'Your thinking time isn’t counted'), d.agents ? tile(nf(d.agents), d.agents === 1 ? 'subagent' : 'subagents', `${money(d.agentCost)} of the total`) : null),
    h('div', { class: 'cols' },
      h('section', {}, h('h3', {}, 'Where the money went'), h('table', { class: 'made' }, h('thead', {}, h('tr', {}, h('th'), h('th', { class: 'num' }, 'Tokens'), h('th', { class: 'num' }, 'Cost'))), h('tbody', {}, saved.map(([a, t, c]) => h('tr', {}, h('td', {}, a), h('td', { class: 'num' }, nf(t)), h('td', { class: 'num' }, money(c)))), h('tr', { class: 'total' }, h('td', {}, 'Total'), h('td', { class: 'num' }, nf(sent + T.output)), h('td', { class: 'num' }, money(C.total))))),
        h('p', { class: 'jm' }, 'The conversation is sent again with every request, so the same text is counted many times.'), d.unpriced ? h('p', { class: 'bad' }, `${plural(d.unpriced, 'request')} used a model with no known price and isn’t in the cost.`) : null),
      h('section', {}, h('h3', {}, 'Cost of each prompt'), h('div', { class: 'scroll' }, cheap.map(p => hbar(`${p.n}. ${p.title}`, p.cost, cheap[0].cost, money(p.cost), () => go(p.n)))), h('p', { class: 'jm' }, 'Most expensive first. Click one to go to it.')),
      h('section', {}, h('h3', {}, 'Tools used'), tools.length ? h('div', { class: 'scroll' }, tools.map(([n, c]) => hbar(toolName(n), c, tools[0][1], nf(c)))) : h('p', { class: 'soft' }, 'None')),
      h('section', {}, h('h3', {}, 'Models'), h('table', { class: 'made' }, h('tbody', {}, models.map(([n, m]) => h('tr', {}, h('td', {}, n), h('td', { class: 'num' }, plural(m.requests, 'request')), h('td', { class: 'num' }, money(m.cost)))))))),
    h('h2', {}, 'Your usage, all sessions'), h('p', { class: 'jm' }, 'From the logs on this computer. Use on the Claude website, phone or another computer isn’t included, except in your plan’s limits.'),
    h('div', { class: 'cols' },
      h('section', { id: 'planlimits' }, h('h3', {}, 'Your plan’s limits'), limitMeters(u.limits)),
      h('section', {}, h('h3', {}, 'Recent use'), h('table', { class: 'made' }, h('thead', {}, h('tr', {}, h('th'), h('th', { class: 'num' }, 'Tokens'), h('th', { class: 'num' }, 'Cost'))), h('tbody', {}, win('About the last 5 hours', u.last?.h5), win('Last 7 days', u.last?.d7), win('Last 30 days', u.last?.d30)))),
      h('section', {}, h('h3', {}, 'Cost per day'), h('div', { class: 'days' }, days.map(([x, c, t]) => { const i = h('i'); i.style.height = (c ? Math.max(2, 100 * c / peak) : 0) + '%'; return h('div', { title: `${day(x)}: ${money(c)}, ${k(t)} tokens`, role: 'img', 'aria-label': `${day(x)}: ${money(c)}` }, i); })), h('div', { class: 'daysx' }, h('span', {}, day(days[0][0])), h('span', {}, `busiest day ${money(peak)}`), h('span', {}, 'today'))))));
}
// The strip under the top bar: your plan's limits, always in view.
let limitsAt = 0;
async function showLimits(now) {
  if (!shown('limits')) { $('limits').hidden = true; return; }
  if (now !== true && Date.now() - limitsAt < 4000) return;
  limitsAt = Date.now();
  let l; try { l = await get('/api/limits'); } catch { return; }
  const one = (x, name) => {
    if (!x) return null;
    const used = Math.round(x.used), i = h('i'); i.style.width = Math.min(100, used) + '%';
    return h('span', { class: 'lim' + (used >= 95 ? ' full' : used >= 80 ? ' high' : '') }, name, h('span', { class: 'meterbar', 'aria-hidden': 'true' }, i), h('b', { class: 'num' }, used + '%'), used >= 80 ? h('b', {}, used >= 95 ? '⚠ nearly used up' : '⚠ getting high') : null, x.resets ? h('span', { class: 'soft' }, 'resets in ' + until(x.resets)) : null);
  };
  const parts = l ? [one(l.five_hour, '5-hour limit'), one(l.seven_day, 'Weekly limit')].filter(Boolean) : [];
  $('limits').hidden = !l || !shown('limits');
  if (l) $('limits').replaceChildren(...(parts.length ? parts : ['Plan limits: no current figures. They update when you next use Claude Code.']), h('span', { class: 'soft when' }, 'updated ' + new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
}
$('limits').onclick = async () => { await showStats(); $('planlimits')?.scrollIntoView({ block: 'center' }); };
setInterval(() => showLimits(), 15000);
showLimits();
$('statsb').onclick = showStats;
$('stats').onclick = e => { if (e.target === $('stats')) $('stats').close(); };
