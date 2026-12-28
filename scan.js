// Adds up every log on this computer: spend per day (to share out a subscription), and how much
// Claude Code's own totals exceed the logs (small background calls). Runs apart from the server so the page stays quick.
const fs = require('fs'), path = require('path'), os = require('os');
const { costOf, usageOf, checked } = require('./lib/cost');
const ROOT = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const OUT = path.join(process.env.LIFECYCLE_DATA || path.join(__dirname, 'data'), 'usage.json');
let old = {};
try { const o = JSON.parse(fs.readFileSync(OUT, 'utf8')); if (o.prices === checked() && o.v === 2) old = o.files; } catch { /* first run */ }
const files = {};
for (const f of fs.readdirSync(ROOT, { recursive: true })) {
  if (!f.endsWith('.jsonl')) continue;
  const full = path.join(ROOT, f);
  let size; try { size = fs.statSync(full).size; } catch { continue; }
  if (old[f]?.size === size) { files[f] = old[f]; continue; }
  const seen = new Map(); let own = null;
  for (const l of fs.readFileSync(full, 'utf8').split('\n')) {
    if (!l.includes('"type":"assistant"') && !l.startsWith('{"type":"cost-state"')) continue;
    let r; try { r = JSON.parse(l); } catch { continue; }
    if (r.type === 'cost-state') own = r.totalCostUSD;
    else if (r.type === 'assistant' && r.message?.usage) { const u = usageOf(r.message.usage); seen.set(r.message.id, [String(r.timestamp).slice(0, 13), costOf(r.message.model, u) || 0, u.fresh + u.cached + u.saved + u.output]); }
  }
  const hours = {};                                // UTC hour -> [dollars, tokens]
  for (const [k, c, t] of seen.values()) { const x = hours[k] ??= [0, 0]; x[0] += c; x[1] += t; }
  files[f] = { size, hours, own };
}
const now = Date.now(), since = now - 30 * 864e5, total = f => Object.values(f.hours).reduce((a, b) => a + b[0], 0);
const local = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const last = { h5: [0, 0], d7: [0, 0], d30: [0, 0] }, days = {};
let month = 0, first = '9', logged = 0, claimed = 0, sessions = 0;
for (const [f, x] of Object.entries(files)) {
  for (const [k, [c, t]] of Object.entries(x.hours)) {
    const at = Date.parse(k + ':00:00Z'), d = local(at);
    if (!(at >= since)) continue;
    month += c; if (d < first) first = d;
    const day = days[d] ??= [0, 0]; day[0] += c; day[1] += t;
    for (const [w, ms] of [['h5', 5 * 36e5], ['d7', 7 * 864e5], ['d30', 30 * 864e5]]) if (at + 36e5 > now - ms) { last[w][0] += c; last[w][1] += t; }
  }
  if (!x.own) continue;
  const inside = f.slice(0, -6) + path.sep, sum = total(x) + Object.entries(files).filter(([g]) => g.startsWith(inside)).reduce((a, [, y]) => a + total(y), 0);
  if (sum > 0 && x.own >= sum * 0.999) { logged += sum; claimed += x.own; sessions++; }     // a lower total is just out of date
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT + '.tmp', JSON.stringify({ v: 2, prices: checked(), at: Date.now(), last, days, month, first, sessions, background: logged ? claimed / logged - 1 : null, files }));
fs.renameSync(OUT + '.tmp', OUT);
