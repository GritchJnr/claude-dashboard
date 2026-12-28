// node demo.js   shows the dashboard with made-up sessions, to try it or take pictures without your own data.
// Everything it writes goes in a temporary folder, which it removes when you stop it.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const PORT = Number(process.env.PORT) || 4518, WIN = process.platform === 'win32';
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-lifecycle-demo-')), CLAUDE = path.join(DIR, 'claude'), DATA = path.join(DIR, 'data');
const sleep = t => new Promise(r => setTimeout(r, t)), json = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); };
// The helper programs stop when this one does, even if it is closed by force.
const LEAVE = "process.stdin.on('end', () => process.exit()).on('error', () => process.exit()).resume();";
let ids = 0; const handled = [];
const uid = p => `${p}-${String(++ids).padStart(5, '0')}`;
const filler = (what, chars) => (what + '\n').repeat(Math.ceil(chars / (what.length + 1))).slice(0, chars);

const TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'mcp__github__get_issue', 'mcp__postgres__query'].map(name => ({ name, description: filler(`How to use ${name}.`, 3800) }));

// One made-up session. `play` writes a prompt's records; with live on it waits between them, as the real thing would.
class Session {
  constructor(id, folder, title, entry) {
    Object.assign(this, { id, folder, title, entry, cwd: `/home/demo/${folder}`, ctx: 0, clock: 0 });
    this.file = path.join(CLAUDE, 'projects', `-home-demo-${folder}`, id + '.jsonl'); this.events = path.join(DATA, 'events', id + '.jsonl');
    for (const f of [this.file, this.events]) fs.mkdirSync(path.dirname(f), { recursive: true });
    // Something has to be running for the session to count as open.
    this.proc = spawn(process.execPath, ['-e', LEAVE], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  }
  state(status) { json(path.join(CLAUDE, 'sessions', this.proc.pid + '.json'), { pid: this.proc.pid, sessionId: this.id, cwd: this.cwd, status, version: '2.1.358', entrypoint: this.entry || 'cli', updatedAt: Date.now() }); }
  log(r) { fs.appendFileSync(this.file, JSON.stringify({ ...r, timestamp: new Date(this.clock).toISOString(), cwd: this.cwd, sessionId: this.id, version: '2.1.358' }) + '\n'); }
  hook(name, o = {}) { fs.appendFileSync(this.events, JSON.stringify({ ts: this.clock, hook_event_name: name, ...o }) + '\n'); }
  async wait(ms) { if (this.live) { await sleep(ms); this.clock = Date.now(); } else this.clock += ms; }
  note(type, text, extra) { this.log({ type: 'attachment', uuid: uid('a'), attachment: { type, ...extra }, rendered: [{ content: text }] }); this.added += text.length; }
  async play(p, live) {
    this.live = live; if (live) { this.clock = Date.now(); this.state('busy'); }
    const pid = uid('p'), first = !this.ctx;
    this.added = p.ask.length; this.log({ type: 'user', uuid: uid('u'), promptId: pid, origin: { kind: 'human' }, message: { role: 'user', content: p.ask } });
    await this.wait(500); this.hook('UserPromptSubmit', { prompt_id: pid });
    if (first) {
      this.log({ type: 'ai-title', aiTitle: this.title });
      this.log({ type: 'api-request-shape', shapeHash: 'shape', shape: { system: [{ type: 'text', text: filler('You are Claude Code. (Made-up text for the demo.)', 14000) }], tools: TOOLS } });
      const guide = filler(`# ${this.folder}\nUse small functions. Run the tests before finishing.`, 2600);
      this.note('instructions', guide, { files: [{ path: `${this.cwd}/CLAUDE.md`, type: 'Project', content: guide }] });
      this.note('environment', filler('Working folder and system details.', 700)); this.note('skill_listing', filler('- design-kit:palette: choose colours for a page\n- release-notes: write release notes', 6400), { skillCount: 6 });
      this.ctx = 13000;
    }
    await this.wait(700);
    for (const [i, r] of p.rounds.entries()) {
      const id = uid('r'), last = i === p.rounds.length - 1;
      this.log({ type: 'api-request', id, shapeHash: 'shape', querySource: 'repl_main_thread', params: { model: 'claude-opus-5-6', output_config: { effort: 'medium' } } });
      const added = Math.round(this.added / 3.6) + (i || !first ? 0 : 13000), before = i || !first ? this.ctx : 0, lost = p.after && !i ? before : 0; this.added = 0;
      await this.wait(r.wait || 2200);
      const output = 160 + (r.think || '').length + (r.say || '').length + (r.tools || []).length * 110;
      const say = content => this.log({ type: 'assistant', uuid: uid('b'), requestRef: id, thinkingDurationMs: content.type === 'thinking' ? 1800 : undefined,
        message: { model: 'claude-opus-5-6', role: 'assistant', stop_reason: last ? 'end_turn' : 'tool_use', usage: { input_tokens: 4, cache_read_input_tokens: before - lost, cache_creation_input_tokens: added + lost, output_tokens: output }, content: [content] } });
      const sent = before + added, cut = Math.round(added * 0.12); handled.push({ timestamp: new Date(this.clock).toISOString(), cache_read_tokens: before - lost, cache_write_tokens: added + lost, uncached_input_tokens: 4, output_tokens: output, input_tokens_original: sent + cut, input_tokens_optimized: sent, tokens_saved: cut, optimization_latency_ms: 180 + sent / 200, transforms_applied: ['anthropic:tool_schema_compaction', 'router:bash:lossless_search'] });
      if (r.think) { say({ type: 'thinking', thinking: r.think }); await this.wait(900); }
      if (r.say) { say({ type: 'text', text: r.say }); await this.wait(500); }
      this.ctx = before + added + output;
      const calls = (r.tools || []).map(([name, input, result, ms, ask]) => ({ id: uid('toolu'), name, input, result, ms, ask }));
      for (const t of calls) { say({ type: 'tool_use', id: t.id, name: t.name, input: t.input }); }
      for (const t of calls) {
        if (t.ask) { await this.wait(300); this.hook('PermissionRequest', { prompt_id: pid, tool_name: t.name }); await this.wait(t.ask); }
        this.hook('PreToolUse', { prompt_id: pid, tool_name: t.name, tool_use_id: t.id }); await this.wait(t.ms || 900);
        this.hook('PostToolUse', { prompt_id: pid, tool_name: t.name, tool_use_id: t.id });
        this.log({ type: 'user', uuid: uid('u'), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: t.id, content: t.result }] }, permissionDecision: { decision: 'allow', source: t.ask ? 'user' : 'rule' } }); this.added += t.result.length;
      }
      await this.wait(300);
    }
    this.hook('Stop', { prompt_id: pid }); if (live) this.state('idle');
  }
}

const code = (name, chars) => filler(`// ${name}\nexport function applyDiscount(total, code) {\n  return code ? total * (1 - code.percent / 100) : total;\n}`, chars);
const shop = f => ({ file_path: `/home/demo/storefront/${f}` }), docs = f => ({ file_path: `/home/demo/docs-site/${f}` }), api = f => ({ file_path: `/home/demo/weather-api/${f}` });
const SHOP = [
  { ask: 'The basket shows the wrong total when I add two discount codes. Can you find out why and fix it?', rounds: [
    { think: 'I should look at how the total is worked out before changing anything. The basket code is the place to start.', say: 'I’ll start with how the basket adds up its total.', tools: [['Grep', { pattern: 'applyDiscount', path: '/home/demo/storefront/src' }, 'src/basket.js:14\nsrc/checkout.js:32\ntest/basket.test.js:8', 700], ['Read', shop('src/basket.js'), code('basket.js', 5200), 900], ['Read', shop('src/checkout.js'), code('checkout.js', 7400), 900]] },
    { think: 'The second code is applied to the original price, not to the already reduced one. I will write a failing test first.', say: 'Found it: each code is taken off the original price. I’ll add a test that shows the problem, then fix it.', tools: [['Edit', { ...shop('test/basket.test.js'), old_string: '// more', new_string: 'test("two codes")' }, 'The file has been updated.', 700], ['Bash', { command: 'npm test -- basket', description: 'Run the basket tests' }, filler('✕ two codes: expected 72, got 70', 900), 2600]] },
    { say: 'The test fails as expected. Now the fix.', tools: [['Edit', { ...shop('src/basket.js'), old_string: 'total', new_string: 'reduced' }, 'The file has been updated.', 700], ['Bash', { command: 'npm test', description: 'Run every test' }, filler('✓ basket  ✓ checkout  ✓ two codes', 1400), 3200, 1500]] },
    { think: 'All tests pass. I can sum up.', say: 'Fixed. Each discount code was taken off the original price instead of the reduced one, so two codes together took off too much. The second code now applies to the reduced price. I added a test for it, and all the tests pass.' }] },
  { ask: 'Is there an open issue for this? If so, tell me what it asked for.', rounds: [
    { say: 'I’ll look it up.', tools: [['mcp__github__get_issue', { query: 'discount code total' }, filler('Issue 42: Two discount codes give the wrong total. Expected: codes apply one after the other.', 1900), 1800]] },
    { think: 'Check the numbers in the orders table too, to see how many orders were affected.', tools: [['mcp__postgres__query', { query: 'select count(*) from orders where codes > 1' }, 'count: 18', 1300]] },
    { say: 'Yes, issue 42. It asks for codes to apply one after the other, which is what the fix does. 18 past orders used more than one code, so you may want to check those.' }] },
  { ask: 'Add free delivery for orders over £50.', rounds: [
    { think: 'Delivery is worked out in checkout.js. I need the current rules.', tools: [['Read', shop('src/delivery.js'), code('delivery.js', 3600), 800], ['Glob', { pattern: 'src/**/*.js', path: '/home/demo/storefront' }, 'src/basket.js\nsrc/checkout.js\nsrc/delivery.js', 500]] },
    { say: 'Delivery has its own file, so this is a small change.', tools: [['Edit', { ...shop('src/delivery.js'), old_string: 'fee', new_string: 'total > 50 ? 0 : fee' }, 'The file has been updated.', 700], ['Bash', { command: 'npm test', description: 'Run every test' }, filler('✓ basket  ✓ checkout  ✓ delivery', 1200), 2800]] },
    { say: 'Done. Delivery is free when the basket is over £50 after discounts. All the tests pass.' }] },
];
const DOCS = [
  { ask: 'Update the install page for the newest Node version.', rounds: [
    { think: 'I should check which version is current rather than guess.', say: 'I’ll check the current version first.', tools: [['WebSearch', { query: 'current Node LTS version' }, filler('Node.js releases: the current LTS version.', 2600), 1900], ['WebFetch', { url: 'https://nodejs.org/en/about/previous-releases' }, filler('Release schedule and support dates.', 5200), 1700]] },
    { tools: [['Read', docs('install.md'), filler('## Install\nYou need Node installed first.', 2400), 800], ['Edit', { ...docs('install.md'), old_string: 'Node', new_string: 'Node LTS' }, 'The file has been updated.', 700]] },
    { say: 'The install page now points to the current long-term support version, with a link to the release schedule.' }] },
];
const WEATHER = [
  { ask: 'Why is the forecast endpoint slow?', rounds: [
    { think: 'Look at the handler, then time it.', tools: [['Read', api('src/forecast.py'), code('forecast.py', 6100), 700], ['Bash', { command: 'python bench.py', description: 'Time the forecast endpoint' }, filler('forecast: 840 ms, of which 790 ms is the upstream call', 700), 2100]] },
    { think: 'I should see how often the same place is asked for.', tools: [['Bash', { command: 'cat logs/requests.log', description: 'Look through the request log' }, filler('GET /forecast?place=leeds 200 840ms', 52000), 1200], ['Read', api('src/provider.py'), code('provider.py', 21000), 800]] },
    { tools: [['Grep', { pattern: 'cache', path: '/home/demo/weather-api' }, 'No matches found', 500]] },
    { say: 'Nearly all of the 840 ms is spent waiting for the weather provider. The same place is often asked for twice in a minute, so a short cache would help most.' }] },
  { after: 95 * 6e4, ask: 'Add that cache, for one minute.', rounds: [
    { tools: [['Edit', { ...api('src/forecast.py'), old_string: 'fetch', new_string: 'cached(60)' }, 'The file has been updated.', 700], ['Bash', { command: 'pytest', description: 'Run every test' }, filler('passed', 900), 2400]] },
    { say: 'Added. Repeat requests within a minute now take about 5 ms. All the tests pass.' }] },
];

// Stands in for a compression proxy, so the map has one to show. It carries no traffic.
let requests = 214, removed = 486200;
const proxy = http.createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify(q.url === '/health' ? { service: 'headroom-proxy', status: 'healthy', version: 'demo' } : q.url === '/stats' ? { request_logs: handled, overhead: { average_ms: 240 }, summary: { api_requests: requests, mode: 'token', compression: { requests_compressed: requests - 30, total_tokens_removed: removed, total_tokens_before: 3120000 }, cost: { total_saved_usd: removed * 2e-6 } } } : {})); });

let server, all = [], ended = false;
function end(code = 0) {
  if (ended) return; ended = true;
  server?.kill(); all.forEach(s => s.proc.kill());
  setTimeout(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { console.log('Could not remove ' + DIR); } process.exit(code); }, 300);
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) try { process.on(s, () => end()); } catch { /* not on this system */ }

(async () => {
  await new Promise(ok => proxy.listen(0, '127.0.0.1', ok));
  json(path.join(CLAUDE, 'settings.json'), { env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${proxy.address().port}` }, statusLine: { type: 'command', command: 'node /demo/hooks/usage.js' },
    hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'node /demo/hooks/emit.js' }] }], PostToolUse: [{ hooks: [{ type: 'command', command: 'sh /demo/format.sh' }] }] } });
  json(path.join(CLAUDE, '.claude.json'), { mcpServers: { github: { url: 'https://mcp.example.com/github' }, postgres: { command: 'postgres-mcp' } } });
  const now = Date.now(); json(path.join(DATA, 'limits.json'), { at: now, five_hour: { used: 42, resets: now + 2.4 * 36e5 }, seven_day: { used: 18, resets: now + 4 * 864e5 } });
  const a = new Session('demo-storefront', 'storefront', 'Fix the basket total', 'claude-vscode'), b = new Session('demo-docs-site', 'docs-site', 'Refresh the install guide', 'claude-jetbrains'), c = new Session('demo-weather-api', 'weather-api', 'Speed up the forecast', 'claude-vscode');
  all = [a, b, c];
  const past = async (s, list, ago) => { s.clock = now - ago; for (const p of list) { s.clock += p.after || 0; await s.play(p); s.clock += 40e3; } s.state('idle'); };
  await past(c, WEATHER, 170 * 6e4); await past(b, DOCS, 30 * 6e4); await past(a, SHOP, 12 * 6e4);
  // Only what the server needs is passed on, so nothing from your own setup shows up.
  const env = { CLAUDE_CONFIG_DIR: CLAUDE, LIFECYCLE_DATA: DATA, LIFECYCLE_CHAT: 'off', PORT: String(PORT), PATH: WIN ? [`${process.env.SystemRoot}\\System32`, `${process.env.SystemRoot}\\System32\\WindowsPowerShell\\v1.0`].join(';') : '/usr/bin:/bin' };
  for (const k of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOME', 'LANG']) if (process.env[k]) env[k] = process.env[k];
  const leave = path.join(DIR, 'leave.js'); fs.writeFileSync(leave, LEAVE);
  server = spawn(process.execPath, ['--require', leave, path.join(__dirname, 'server.js')], { env, stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true }); server.on('exit', x => end(x || 0));
  console.log(`Demo with made-up sessions: http://localhost:${PORT}\nPress Ctrl+C to stop.`);
  await sleep(Number(process.env.DEMO_WAIT) || 6000);
  for (let i = 0; !ended; i++) { const [s, p] = i % 4 === 3 ? [b, DOCS[0]] : [a, SHOP[i % 4]]; await s.play(p, true); requests += p.rounds.length; removed += 2100 * p.rounds.length; await sleep(5000); }
})().catch(e => { console.error(e.message); end(1); });
