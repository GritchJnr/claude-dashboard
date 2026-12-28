// node --test test/
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { derive, guessFiles } = require('../lib/parse');
const at = s => new Date(1e12 + s * 1000).toISOString();
const usage = { input_tokens: 10, cache_read_input_tokens: 80, cache_creation_input_tokens: 10, output_tokens: 5 };
const log = [
  { type: 'user', uuid: 'u1', promptId: 'p1', origin: { kind: 'human' }, timestamp: at(0), message: { content: 'read it' } },
  { type: 'attachment', uuid: 'a1', timestamp: at(0), attachment: { type: 'instructions', files: [{ path: 'C:\\x\\CLAUDE.md', content: 'hi' }] }, rendered: [{ content: 'hi' }] },
  { type: 'api-request-shape', shapeHash: 's', systemChars: 100, system: 'x', tools: [{ name: 'Read', chars: 100 }] },
  { type: 'api-request', id: 'r1', shapeHash: 's', querySource: 'repl_main_thread', timestamp: at(1), params: { model: 'm' } },
  { type: 'assistant', uuid: 'b1', requestRef: 'r1', timestamp: at(2), message: { stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.js' } }] } },
];
const rest = [
  { type: 'user', uuid: 'u2', timestamp: at(4), message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'body' }] } },
  { type: 'api-request', id: 'r2', shapeHash: 's', querySource: 'repl_main_thread', timestamp: at(5), params: { model: 'm' } },
  { type: 'assistant', uuid: 'b2', requestRef: 'r2', timestamp: at(6), message: { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'done' }] } },
];
test('a whole turn runs from prompt to done, in rounds', () => {
  const [t] = derive([...log, ...rest]).turns;
  assert.deepEqual(t.events.map(e => [e.round, e.stage]), [[1, 'prompt'], [1, 'context'], [1, 'request'], [1, 'tools'], [2, 'request'], [2, 'reply'], [2, 'done']]);
  assert.equal(t.status, 'done');
  assert.equal(t.events[2].input, 100);
  assert.deepEqual(t.files.map(f => f.hows), [{ loaded: 1 }, { read: 1 }]);
});
test('an unfinished turn reports the running tool and a permission wait', () => {
  assert.equal(derive(log).turns[0].now.text, 'Running Read');
  const ask = { hook_event_name: 'PermissionRequest', tool_name: 'Read', prompt_id: 'p1', ts: 1e12 + 2500 };
  assert.equal(derive(log, [ask]).turns[0].now.text, 'Waiting for permission: Read');
});
test('file guesses skip links and heredoc text', () => {
  assert.deepEqual(guessFiles("cat src/a.js https://x.com/b.js > ~/out.json <<'E'\nnot/this.js\nE\n"), ['src/a.js', '~/out.json']);
});
test('the installer keeps other hooks, does not duplicate, and undoes itself', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), f = path.join(dir, 'settings.json');
  const original = { model: 'opus', hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'mine' }] }] } };
  fs.writeFileSync(f, JSON.stringify(original));
  const run = (...a) => execFileSync(process.execPath, [path.join(__dirname, '..', 'install-hooks.js'), ...a], { env: { ...process.env, CLAUDE_SETTINGS: f }, encoding: 'utf8' });
  run();
  assert.equal(JSON.parse(fs.readFileSync(f)).hooks.UserPromptSubmit.length, 2);
  assert.match(run(), /No change/);
  run('--remove');
  assert.deepEqual(JSON.parse(fs.readFileSync(f)), original);
});
test('the hook stores no prompt text, prints nothing and survives bad input', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), emit = path.join(__dirname, '..', 'hooks', 'emit.js');
  const run = input => spawnSync(process.execPath, [emit], { input, env: { ...process.env, LIFECYCLE_DATA: dir }, encoding: 'utf8' });
  const r = run(JSON.stringify({ session_id: 'abc', hook_event_name: 'UserPromptSubmit', prompt: 'SECRET', tool_input: { a: 'SECRET' } }));
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
  assert.ok(!fs.readFileSync(path.join(dir, 'events', 'abc.jsonl'), 'utf8').includes('SECRET'));
  assert.equal(run('not json').status, 0);
});
test('costs match a total recorded by Claude Code, and unknown models have no price', () => {
  const { costOf } = require('../lib/cost');
  assert.equal(costOf('claude-opus-5-5', { fresh: 2, cached: 0, saved: 39703, output: 40 }).toFixed(6), '0.318432');
  assert.equal(costOf('some-other-model', { fresh: 1, cached: 0, saved: 0, output: 0 }), null);
});
test('tokens are exact at a response and estimated in between', () => {
  const [t] = derive([...log, ...rest]).turns, [prompt, , req, tool] = t.events;
  assert.ok(prompt.est); assert.equal(req.ctx, 100); assert.ok(!req.est); assert.ok(tool.ctx > 105);
});
test('a request splits into earlier, added and written, and adds up', () => {
  const big = { ...usage, cache_read_input_tokens: 100, cache_creation_input_tokens: 40 };
  const more = structuredClone([...log, ...rest]); for (const r of more) if (r.message) r.message.model = 'claude-opus-5-6'; more.at(-1).message.usage = big;
  const [a, b] = derive(more).turns[0].events.filter(e => e.kind === 'request').map(e => e.made);
  assert.equal(a.first, true); assert.equal(a.added.tokens, 100);
  assert.equal(b.earlier.tokens, 100); assert.equal(b.added.tokens, 50); assert.equal(b.output.tokens, 5);
  assert.ok(Math.abs(b.earlier.cost + b.added.cost + b.output.cost - b.total) < 1e-12);
  assert.deepEqual(b.added.items.map(x => x.label), ['Claude’s last output', 'Result: Read · a.js']);
  assert.deepEqual(b.added.items.map(x => x.group), ['claude', 'results']);
  assert.deepEqual(a.added.items.map(x => x.group), ['system', 'tools', 'prompts', 'context']);
  assert.deepEqual(derive(more).turns[0].included.map(f => f.how), ['loaded', 'read']);
});
test('prices are read from the pricing page, and a changed page is refused', () => {
  const { parse } = require('../update-prices');
  const row = (n, ...p) => '| ' + [n, ...p.map(x => '$' + x + ' / MTok')].join(' | ') + ' |';
  const md = [row('Claude Opus 5.6', 4, 5, 8, '0.20', 20), row('Claude Opus 5', 5, 6.25, 10, 0.5, 25), row('Claude Sonnet 5', 2, 2.5, 4, 0.2, 10), row('Claude Fable 5', 10, 12.5, 20, 1, 50), row('Claude Haiku 4.5', 1, 1.25, 2, 0.1, 5), row('Claude Haiku 4.5 (for prompts over 100,000 tokens)', 5, 6, 7, 1, 9), '### Fast mode pricing', row('Claude Opus 5.6', 8, 40)].join('\n');
  const p = parse(md);
  assert.deepEqual(p.models['opus-5-6'], [4, 5, 8, 0.2, 20]); assert.equal(p.long['haiku-4-5'].over, 100000); assert.equal(p.fast['opus-5-6'], 2);
  assert.throws(() => parse('nothing here'));
});
test('a hook script is described by its opening comment', () => {
  assert.equal(require('../lib/setup').describe('#!/usr/bin/env node\n// Stops big\n// messages.\nconst a = 1; // no'), 'Stops big messages.');
});
test('the usage status line saves the percentages and shows them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), run = input => spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', 'usage.js')], { input, env: { ...process.env, LIFECYCLE_DATA: dir }, encoding: 'utf8' });
  assert.equal(run(JSON.stringify({ rate_limits: { five_hour: { used_percentage: 23.4, resets_at: 2e9 }, seven_day: { used_percentage: 41, resets_at: 2e9 } } })).stdout.trim(), '5-hour 23% · week 41%');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'limits.json'))).five_hour.resets, 2e12);
  assert.equal(run('{}').stdout, ''); assert.equal(run('bad').status, 0);
});
test('the usage status line is only added when asked, never over an existing one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), f = path.join(dir, 's.json'), run = (...a) => execFileSync(process.execPath, [path.join(__dirname, '..', 'install-hooks.js'), ...a], { env: { ...process.env, CLAUDE_SETTINGS: f }, encoding: 'utf8' }), read = () => JSON.parse(fs.readFileSync(f));
  fs.writeFileSync(f, '{}'); run(); assert.equal(read().statusLine, undefined);
  run('--usage'); assert.match(read().statusLine.command, /usage\.js/); run('--remove'); assert.deepEqual(read(), {});
  fs.writeFileSync(f, JSON.stringify({ statusLine: { type: 'command', command: 'mine' } })); run('--usage'); assert.equal(read().statusLine.command, 'mine');
});
test('opening a file never runs it, and only real local paths are found', { skip: process.platform !== 'win32' }, () => {
  const { locate, kindOf, plan } = require('../lib/open'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life open-')), put = (n, b) => { const f = path.join(dir, n); fs.writeFileSync(f, b); return f; };
  for (const n of ['a.js', 'b.bat', 'c.ps1', 'd.vbs', 'e.html']) assert.match(plan(put(n, 'text'), 'open').cmd, /(Code|notepad)\.exe$/i, n);
  for (const n of ['x.exe', 'x.lnk', 'x.docm']) assert.match(plan(put(n, Buffer.from([77, 90, 0, 1])), 'open').args[0], /^\/select,"/, n);
  assert.deepEqual(plan(put('p.png', Buffer.from([1, 0])), 'open').args, ['"' + path.join(dir, 'p.png') + '"']);
  assert.match(plan(path.join(dir, 'a.js'), 'folder').args[0], /^\/select,"/);
  assert.equal(kindOf(dir, 'a.js'), 'file'); assert.equal(kindOf(dir, '.'), 'folder'); assert.equal(kindOf(dir, 'none.js'), null);
  for (const p of ['\\\\host\\share\\a.js', '//host/a.js', '*.js', 'a"b', '']) assert.equal(locate(dir, p), null, p);
  assert.equal(locate(undefined, 'a.js'), null);
});
test('the setup check names the app Claude Code runs in', () => {
  const { placeOf, connector, isLocal } = require('../lib/detect'), tree = (...n) => new Map(n.map((name, i) => [i + 1, { name, parent: i + 2 }]));
  assert.deepEqual(placeOf(1, tree('claude', 'powershell', 'WindowsTerminal', 'explorer')), { app: 'Windows Terminal', shell: 'PowerShell', wrapped: undefined });
  assert.equal(placeOf(1, tree('claude', 'zsh', 'Code Helper (Plugin)', 'Code')).app, 'VS Code');
  assert.equal(placeOf(1, tree('claude', 'node'), 'claude-vscode').app, 'VS Code extension');
  assert.equal(placeOf(1, tree('claude', 'headroom', 'bash', 'gnome-terminal-server')).wrapped, 'Headroom');
  assert.equal(connector(new Map(), 'claude_ai_Notion').where, 'cloud'); assert.equal(connector(new Map(), 'odd').where, 'unknown');
  assert.ok(isLocal('127.0.0.1')); assert.ok(!isLocal('127.0.0.1.evil.example'));
});
test('the setup check finds a proxy and gives away no secrets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), web = require('http').createServer((q, r) => { r.setHeader('Content-Type', 'application/json'); r.end(q.url === '/health' ? '{"service":"headroom-proxy","status":"healthy","version":"9.9"}' : '{}'); });
  await new Promise(ok => web.listen(0, '127.0.0.1', ok)); const at = '127.0.0.1:' + web.address().port;
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://me:hunter2@' + at, ANTHROPIC_AUTH_TOKEN: 'sk-secret' }, hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'rtk hook claude --key abc123' }] }] } }));
  fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { far: { url: 'https://mcp.example.com/x?key=abc123' }, near: { command: 'npx', env: { K: 'abc123' } } } }));
  const out = await new Promise(ok => require('child_process').execFile(process.execPath, ['-e', "require('./lib/detect').detect().then(d=>console.log(JSON.stringify({...d,mcp:[...d.mcp]})))"], { cwd: path.join(__dirname, '..'), env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, encoding: 'utf8' }, (e, o) => ok(o)));
  web.close(); const d = JSON.parse(out);
  assert.equal(d.proxy.name, 'Headroom'); assert.equal(d.proxy.host, at); assert.equal(d.tools.find(t => t.name === 'RTK').state, 'in use');
  assert.deepEqual(d.mcp.map(m => m[1].where), ['cloud', 'local']); assert.doesNotMatch(out, /hunter2|sk-secret|abc123/);
});
test('steps become traffic to the right place', () => {
  const { placeOf, traffic } = require('../lib/live'), tool = (tool, x) => placeOf({ kind: 'tool', stage: 'tools', tool, ...x });
  assert.equal(tool('Read', { files: [{ path: 'a/b.js' }] }).text, 'Reading b.js'); assert.equal(tool('Bash').to, 'shell'); assert.equal(tool('mcp__x_y__do_it').server, 'x_y'); assert.equal(tool('WebFetch', { detail: 'https://a.example/x?q=1' }).text, 'Fetching a.example');
  const t = traffic({ events: [{ id: 1, kind: 'request', status: 'waiting', ts: 0 }, { id: 2, kind: 'tool', tool: 'Bash', status: 'done', ts: 0, ms: 5 }, { id: 3, kind: 'tool', tool: 'Bash', status: 'done', ts: 99000, ms: 5 }] }, true, 1e5);
  assert.deepEqual([t.active.map(a => a.id), t.recent.map(a => a.id)], [['1'], ['3']]);
});
test('the token count drops when a compaction finishes, not when it starts', () => {
  const compact = { type: 'system', subtype: 'compact_boundary', uuid: 'c1', timestamp: at(8) }, hook = [{ hook_event_name: 'PreCompact', ts: Date.parse(at(7)), trigger: 'auto' }];
  const find = (rows, hooks, label) => derive(rows, hooks).turns.flatMap(t => t.events).find(e => e.label === label);
  const started = find([...log, ...rest], hook, 'Compaction started');
  if (started) assert.ok(started.ctx > 0);
  assert.equal(find([...log, ...rest, compact], [], 'Conversation compacted').ctx, 0);
});
test('hosts are placed on this computer, your network or the internet', async () => {
  const { whereIs } = require('../lib/detect'), own = Object.values(os.networkInterfaces()).flat().find(n => n.family === 'IPv4' && !n.internal)?.address;
  const want = { localhost: 'local', '127.0.0.1': 'local', '[::1]': 'local', '10.0.0.254': 'network', '192.168.77.9': 'network', '172.20.1.1': 'network', '172.32.0.1': 'cloud', '8.8.8.8': 'cloud', ...(own ? { [own]: 'local' } : {}) };
  for (const [h, w] of Object.entries(want)) assert.equal(await whereIs(h), w, h);
});
test('savings price what a result cost until compaction, and name idle tools and plugins', () => {
  const { analyse, pluginsIn } = require('../lib/savings');
  assert.deepEqual([...pluginsIn('Skills:\n- a:one: x\n- plain: y\n- a:two: z')], [['a', 22]]);
  const now = Date.now(), req = (id, ts, x = {}) => ({ id, kind: 'request', ts, model: 'claude-sonnet-5-6', input: 50000, usage: { cached: 1000, saved: 1000, fresh: 0, saved5: 0 }, bill: { read: 1, write: 2, output: 0, total: 3 }, tools: [{ name: 'mcp__idle__x', chars: 10 }, { name: 'Read', chars: 10 }], split: { tools: 200 }, ...x });
  const events = [req('r1', now), { id: 't1', kind: 'tool', tool: 'Bash', status: 'done', ts: now + 1, end: now + 2, size: 3000, detail: 'build' }, req('r2', now + 3), req('r3', now + 4), { id: 'c', kind: 'compact', cleared: true, ts: now + 5 }, req('r4', now + 6)];
  const conv = { session: 's', title: 'T', turns: [{ n: 1, start: now, title: 'hi', events }], lists: [{ ts: now - 1, text: '- spare:skill: ' + 'words '.repeat(40) }] };
  const r = analyse([conv, { ...conv }], now - 1000), by = Object.fromEntries(r.findings.map(f => [f.kind, f]));
  assert.equal(r.requests, 4); assert.equal(r.cost, 12);                                  // the repeated session counts once
  assert.ok(Math.abs(by.output.saving - 1000 * (0.002 + 0.001)) < 1e-9);                  // saved once, read once, then compacted
  assert.equal(by.tools.items[0].label, 'idle'); assert.equal(by.plugins.items[0].label, 'spare');
});
test('the map keeps the newest finished steps for each place', () => {
  const { history } = require('../lib/live'), step = (id, x) => ({ id, kind: 'tool', stage: 'tools', tool: 'Bash', status: 'done', ts: id, input: '{"command":"npm test"}', detail: 'Run tests', ...x });
  const l = history([{ n: 1, events: [step(1), step(2), step(3, { tool: 'Read', input: '{', files: [{ path: 'a/b.js' }] })] }, { n: 2, events: [step(4), step(5, { status: 'running' })] }], 2);
  assert.deepEqual(l.map(s => [s.id, s.turn, s.to]), [[4, 2, 'shell'], [3, 1, 'files'], [2, 1, 'shell']]);
  assert.equal(l[0].cmd, 'npm test'); assert.equal(l[1].cmd, '');
});
test('before and after compares the same length of time, per prompt', () => {
  const { compare } = require('../lib/savings'), now = 1e12, day = 864e5;
  const turn = (id, start, cost) => ({ id, n: 1, kind: 'human', start, title: 'x', events: [{ id: 'q' + id, kind: 'request', ts: start + 1, model: 'claude-sonnet-5-6', input: 1000 * cost, usage: { cached: 1, saved: 1, fresh: 0 }, bill: { read: 0, write: 0, output: cost, total: cost } }] });
  const r = compare([{ session: 's', title: '', turns: [turn('a', now - 9 * day, 50), turn('b', now - 3 * day, 4), turn('c', now - day, 1), turn('d', now - day / 2, 3)] }], now - 2 * day, now);
  assert.equal(r.span, 2 * day); assert.equal(r.before.prompts, 1); assert.equal(r.before.perPrompt, 4);      // the one from nine days ago is outside
  assert.equal(r.after.prompts, 2); assert.equal(r.after.perPrompt, 2); assert.equal(r.after.size, 2000);
});
test('chat asks before a tool runs, passes the answer on, and prices each message', async () => {
  const chat = require('../lib/chat'), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'chat-')), 'fake.js');
  fs.writeFileSync(f, `const out = o => console.log(JSON.stringify(o)); let n = 0;
require('readline').createInterface({ input: process.stdin }).on('line', l => { const o = JSON.parse(l);
  if (o.type === 'user') { out({ type: 'system', subtype: 'init', session_id: 's1', model: process.argv.join(' ') }); out({ type: 'control_request', request_id: 'r' + n, request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'a.txt', content: 'x'.repeat(9000), odd: 'shown' } } }); }
  if (o.type === 'control_response') { out({ type: 'assistant', message: { content: [{ type: 'text', text: o.response.response.behavior + ' ' + (o.response.response.updatedInput?.file_path || '') }] } }); out({ type: 'result', total_cost_usd: ++n, duration_ms: 1 }); } });`);
  const c = chat.start({ cwd: os.tmpdir(), command: [process.execPath, f], mode: 'nonsense' }), got = [], until = t => new Promise(ok => { const look = () => (got.some(e => e.t === t) ? ok(got.splice(0)) : setTimeout(look, 10)); look(); });
  c.listeners.add(e => got.push(e)); c.say('one');
  const ask = (await until('ask')); assert.match(ask.find(e => e.t === 'start').model, /--permission-mode manual/);      // anything unknown falls back to asking
  assert.doesNotMatch(ask.find(e => e.t === 'start').model, /dangerously|bypass/);
  const shown = ask.find(e => e.t === 'ask'); assert.equal(shown.text.length, 9000); assert.match(shown.rest, /shown/);      // all of it
  assert.equal(c.answer('r0', { allow: false }), true); assert.equal(c.answer('r0', { allow: true }), false);
  let e = await until('done'); assert.equal(e.find(x => x.t === 'text').text, 'deny '); assert.equal(e.find(x => x.t === 'done').cost, 1);
  const pid = c.proc.pid, other = { id: 'o', pid: 1, app: 'Zed' }, seen = [other, { id: 's1', pid, app: 'Terminal', shell: 'Bash', version: '9' }], names = l => l.map(r => [r.id, r.app, r.shell]);
  assert.deepEqual(names(chat.withChats(seen)), [['s1', 'Dashboard chat', ''], ['o', 'Zed', undefined]]); assert.equal(chat.withChats(seen)[0].version, '9'); assert.equal(seen[1].app, 'Terminal');
  assert.deepEqual(names(chat.withChats([other])), [['s1', 'Dashboard chat', ''], ['o', 'Zed', undefined]]);      // before the setup check has found it
  c.say('two'); await until('ask'); c.answer('r1', { allow: true }); e = await until('done');
  assert.equal(e.find(x => x.t === 'text').text, 'allow a.txt'); assert.equal(e.find(x => x.t === 'done').cost, 1);
  c.close(); await until('end'); assert.deepEqual(chat.withChats([other]), [other]); assert.ok(chat.hasEnded('s1')); assert.ok(!chat.hasEnded('o'));
});
test('chat finds Claude Code in its usual folder when PATH leaves it out', () => {
  const { program } = require('../lib/chat'), home = fs.mkdtempSync(path.join(os.tmpdir(), 'home-')), dir = path.join(home, '.local', 'bin'), exe = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(exe, '');
  assert.deepEqual(program(home, ''), [exe]);
});
test('what Headroom did is noted once, kept, and holds no text', async () => {
  const { Notes, KEY } = require('../lib/headroom'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hr-')), file = path.join(dir, 'headroom.jsonl');
  const log = { timestamp: '2026-01-01T00:00:00Z', cache_read_tokens: 10, cache_write_tokens: 5, uncached_input_tokens: 2, output_tokens: 7, input_tokens_original: 20, input_tokens_optimized: 15, tokens_saved: 5, optimization_latency_ms: 3, transforms_applied: ['x'], messages: 'secret words' };
  const web = require('http').createServer((q, r) => r.end(JSON.stringify({ request_logs: [log, log], summary: { api_requests: 3, compression: { total_tokens_removed: 5 } } })));
  await new Promise(ok => web.listen(0, '127.0.0.1', ok));
  const a = await new Notes(file).find('10,5,2,7', 'http://127.0.0.1:' + web.address().port); web.close();
  assert.equal(a.request.removed, 5); assert.equal(a.totals.requests, 3);
  const text = fs.readFileSync(file, 'utf8'); assert.equal(text.trim().split('\n').length, 1); assert.doesNotMatch(text, /secret/);
  assert.equal((await new Notes(file).find('10,5,2,7', '')).request.after, 15); assert.equal((await new Notes(file).find('1,1,1,1', '')).request, null);
  assert.ok(!KEY.test('1,2,3')); assert.ok(!KEY.test('../x')); fs.rmSync(dir, { recursive: true });
});
test('the plugin notes every event the installer does, and its files are where it says', () => {
  const root = path.join(__dirname, '..'), { hooks } = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.json'))), f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), 's.json');
  fs.writeFileSync(f, '{}'); execFileSync(process.execPath, [path.join(root, 'install-hooks.js')], { env: { ...process.env, CLAUDE_SETTINGS: f } });
  assert.deepEqual(Object.keys(hooks).sort(), Object.keys(JSON.parse(fs.readFileSync(f)).hooks).sort());
  for (const h of Object.values(hooks).flat().flatMap(g => g.hooks)) { assert.equal(h.command, 'node'); assert.ok(fs.existsSync(h.args[0].replace('${CLAUDE_PLUGIN_ROOT}', root))); }
  const read = n => JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', n)));
  assert.equal(read('marketplace.json').plugins[0].name, read('plugin.json').name);
});
test('/dashboard starts one copy in the background, and only its own page or command can stop it', async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), port = 21000 + process.pid % 20000, url = `http://127.0.0.1:${port}`;
  const env = { ...process.env, CLAUDE_PLUGIN_DATA: data, CLAUDE_CONFIG_DIR: data, LIFECYCLE_PORT: String(port), LIFECYCLE_NO_BROWSER: '1' }; delete env.LIFECYCLE_DATA;
  const type = (command_args, more) => { const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'hooks', 'command.js')], { input: JSON.stringify({ command_name: 'prompt-lifecycle:dashboard', command_source: 'plugin', command_args, ...more }), env, encoding: 'utf8', timeout: 20000 }).stdout; return out && JSON.parse(out); };
  try {
    assert.equal(type('', { command_name: 'other:dashboard' }), '');
    const first = type(''); assert.equal(first.decision, 'block'); assert.match(first.reason, new RegExp('localhost:' + port + '$'));
    assert.equal(type('').reason, first.reason);
    const about = await (await fetch(url + '/api/about')).json(); assert.equal(about.background, true); assert.ok(!JSON.stringify(about).includes(path.basename(data)));
    assert.equal((await fetch(url + '/api/quit', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://evil.test' }, body: '{}' })).status, 403);
  } finally { assert.equal(type('stop').reason, 'The dashboard has stopped.'); }
  await assert.rejects(fetch(url + '/api/about'));
});
test('plan limits from the plugin use a copy that survives updates, and leave other settings alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-')), f = path.join(dir, 's.json'), run = (...a) => execFileSync(process.execPath, [path.join(__dirname, '..', 'open.js'), '--data=' + dir, 'limits', ...a], { env: { ...process.env, CLAUDE_SETTINGS: f }, encoding: 'utf8' }), read = () => JSON.parse(fs.readFileSync(f));
  fs.writeFileSync(f, '{"theme":"dark"}'); run(); assert.ok(read().statusLine.command.includes(path.basename(dir) + '/usage.js')); assert.equal(read().hooks, undefined);
  run('off'); assert.deepEqual(read(), { theme: 'dark' });
  fs.writeFileSync(f, JSON.stringify({ statusLine: { type: 'command', command: 'mine' } })); assert.match(run(), /already/i); run('off'); assert.equal(read().statusLine.command, 'mine');
});
