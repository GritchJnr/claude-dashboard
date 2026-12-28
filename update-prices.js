// node update-prices.js   reads Anthropic's public pricing page and saves the prices to data/prices.json.
// The dashboard also runs this itself once a day. If the page can't be read or looks wrong, the last good prices stay.
const fs = require('fs'), path = require('path');
const URL_ = 'https://platform.claude.com/docs/en/about-claude/pricing.md';
const FILE = path.join(process.env.LIFECYCLE_DATA || path.join(__dirname, 'data'), 'prices.json');

function parse(md) {
  const models = {}, long = {}, fast = {};
  const key = cell => { const m = cell.match(/^Claude ([A-Z][a-z]+) (\d+(?:\.\d+)?)/); return m && `${m[1].toLowerCase()}-${m[2].replace('.', '-')}`; };
  const usd = cell => Number(cell.match(/\$([\d.]+)/)?.[1]);
  for (const row of md.split('\n')) {
    if (!row.startsWith('|')) continue;
    const c = row.split('|').slice(1, -1).map(x => x.trim()), k = key(c[0]), n = c.slice(1).map(usd);
    if (!k || n.some(v => !(v > 0 && v < 1000))) continue;
    if (n.length === 5 && n[0] <= n[4]) {
      const over = c[0].match(/prompts over ([\d,]+) tokens/);
      if (over) long[k] = { over: Number(over[1].replace(/,/g, '')), p: n }; else models[k] ??= n;
    }
  }
  const part = md.split(/^### Fast mode pricing/m)[1]?.split(/^##/m)[0] || '';
  for (const row of part.split('\n')) {
    const c = row.split('|').slice(1, -1).map(x => x.trim()), k = c.length === 3 && key(c[0]);
    if (k && models[k] && usd(c[1]) > 0) fast[k] = usd(c[1]) / models[k][0];
  }
  if (Object.keys(models).length < 5) throw Error('The pricing page has changed and could not be read');
  return { checked: new Date().toISOString().slice(0, 10), models, long, fast };
}
async function update() {
  const r = await fetch(URL_, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error('The pricing page answered ' + r.status);
  const p = parse(await r.text());
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(p, null, 1));
  return p;
}
module.exports = { parse, update, FILE };
if (require.main === module) update().then(p => console.log(`Saved prices for ${Object.keys(p.models).length} models to ${FILE}`), e => { console.error(e.message); process.exit(1); });
