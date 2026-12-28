'use strict';
// What Headroom did to each request. It only remembers its last 10, so the numbers are noted here as they go by.
// Only counts and the names of its steps are kept, never any text from a conversation.
const fs = require('fs'), path = require('path');
const { ask } = require('./detect');

const num = v => (Number.isFinite(v) ? v : 0);
// Claude's own token counts are in both logs, and together they pick out one request.
const keyOf = r => [r.cache_read_tokens, r.cache_write_tokens, r.uncached_input_tokens, r.output_tokens].map(num).join();
const KEY = /^\d{1,12}(,\d{1,12}){3}$/;

class Notes {
  constructor(file) { this.file = file; this.seen = new Map(); this.busy = null; this.totals = null; }
  load() {
    if (this.loaded) return; this.loaded = true;
    let text = ''; try { text = fs.readFileSync(this.file, 'utf8'); } catch { return; /* nothing noted yet */ }
    const lines = text.split('\n').filter(Boolean), keep = lines.slice(-20000);
    for (const l of keep) try { const r = JSON.parse(l); if (KEY.test(r.key)) this.seen.set(r.key, r); } catch { /* damaged line */ }
    if (lines.length > 30000) try { fs.writeFileSync(this.file, keep.join('\n') + '\n'); } catch { /* try again next time */ }
  }
  add(list) {
    this.load();
    const fresh = [];
    for (const r of Array.isArray(list) ? list : []) {
      const key = keyOf(r); if (/^0,0,0,/.test(key) || this.seen.has(key)) continue;
      const x = { key, at: Date.parse(r.timestamp) || 0, before: num(r.input_tokens_original), after: num(r.input_tokens_optimized), removed: num(r.tokens_saved), ms: num(r.optimization_latency_ms), did: (r.transforms_applied || []).map(String).slice(0, 200) };
      this.seen.set(key, x); fresh.push(JSON.stringify(x));
    }
    if (fresh.length) try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.appendFileSync(this.file, fresh.join('\n') + '\n'); } catch { /* still held in memory */ }
  }
  // Asks Headroom what it has done lately. Only ever one question at a time.
  collect(origin) {
    return this.busy ||= ask(origin, '/stats', 4000).then(s => {
      if (!s) return;
      const c = s.summary?.compression || {};
      this.totals = { requests: num(s.summary?.api_requests), mode: String(s.summary?.mode || ''), compressed: num(c.requests_compressed), removed: num(c.total_tokens_removed), before: num(c.total_tokens_before), saved: num(s.summary?.cost?.total_saved_usd), ms: num(s.overhead?.average_ms) };
      this.add(s.request_logs);
    }).finally(() => { this.busy = null; });
  }
  async find(key, origin) {
    this.load();
    if (origin && (!this.totals || !this.seen.has(key))) await this.collect(origin);
    return { totals: this.totals, request: this.seen.get(key) || null };
  }
}
module.exports = { Notes, KEY };
