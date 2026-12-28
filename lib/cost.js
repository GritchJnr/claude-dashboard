// What a request would cost at Anthropic's API prices, in US dollars.
// Per million tokens: [input, 5-minute cache write, 1-hour cache write, cache read, output].
// These are a fallback. update-prices.js saves current ones to data/prices.json.
const fs = require('fs'), { FILE } = require('../update-prices');
let P = {
  checked: '2026-12-28',
  models: {
    'fable-5-2': [8, 10, 16, 0.2, 40], 'fable-5-1': [10, 12.5, 20, 0.25, 50], 'fable-5': [10, 12.5, 20, 1, 50],
    'opus-5-6': [4, 5, 8, 0.2, 20], 'opus-5-5': [4, 5, 8, 0.2, 20], 'opus-5': [5, 6.25, 10, 0.5, 25],
    'sonnet-5-6': [2, 2.5, 4, 0.1, 10], 'sonnet-5-5': [2, 2.5, 4, 0.1, 10], 'sonnet-5': [2, 2.5, 4, 0.2, 10],
    'haiku-5-5': [0.1, 0.125, 0.2, 0.01, 0.5], 'haiku-4-5': [1, 1.25, 2, 0.1, 5],
  },
  long: { 'haiku-5-5': { over: 100000, p: [0.5, 0.625, 1, 0.05, 2.5] } },
  fast: { 'fable-5-2': 2, 'opus-5-6': 2, 'opus-5-5': 2, 'opus-5': 2 },
};
function reload() { try { const p = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (p.models && p.long && p.fast) P = p; } catch { /* use the fallback */ } return P.checked; }
reload();

// Returns null when the price isn't known, so the page can say so instead of showing a wrong number.
function partsOf(model, u) {
  if (model === '<synthetic>') return { read: 0, write: 0, output: 0, total: 0 };
  const name = String(model || '').replace(/^.*claude-/, '').replace(/\[.*$/, '').replace(/-\d{8}$/, '');
  let p = P.models[name];
  if (!p || (u.fast && !P.fast[name])) return null;
  const long = P.long[name];
  if (long && u.fresh + u.cached + u.saved > long.over) p = long.p;
  const x = (u.fast ? P.fast[name] : 1) / 1e6, s5 = u.saved5 || 0;
  const read = u.cached * p[3] * x, write = (u.fresh * p[0] + s5 * p[1] + (u.saved - s5) * p[2]) * x, output = u.output * p[4] * x + (u.searches || 0) * 0.01;
  return { read, write, output, total: read + write + output };
}
const costOf = (model, u) => partsOf(model, u)?.total ?? null;
const usageOf = u => ({ fresh: u.input_tokens || 0, cached: u.cache_read_input_tokens || 0, saved: u.cache_creation_input_tokens || 0, output: u.output_tokens || 0,
  thinking: u.output_tokens_details?.thinking_tokens || 0, saved5: u.cache_creation?.ephemeral_5m_input_tokens || 0, searches: u.server_tool_use?.web_search_requests || 0, fast: u.speed === 'fast' });
module.exports = { costOf, partsOf, usageOf, reload, checked: () => P.checked };
