// node open.js              start the dashboard in the background and open it in your browser
// node open.js stop         stop it
// node open.js limits       show your plan's limits, by adding a status line (only if you have none)
// node open.js limits off   take that status line out again
// The plugin runs this when you type /dashboard. --data=<folder> says where to keep what it records.
const fs = require('fs'), path = require('path'), net = require('net'), crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const FIRST = Number(process.env.LIFECYCLE_PORT) || 4517, WIN = process.platform === 'win32';
const wait = ms => new Promise(r => setTimeout(r, ms));
// Changes when the files do, so an update replaces a copy that is still running.
const build = () => { const s = f => { try { const x = fs.statSync(path.join(__dirname, f)); return x.mtimeMs + '.' + x.size; } catch { return ''; } }; return crypto.createHash('sha256').update([__dirname, s('server.js'), ...fs.readdirSync(path.join(__dirname, 'lib')).map(f => s('lib/' + f))].join()).digest('hex').slice(0, 12); };

async function about(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/api/about`, { signal: AbortSignal.timeout(1500) }), d = await r.json(); return d.app === 'prompt-lifecycle' ? { ...d, port } : null; } catch { return null; }
}
const free = port => new Promise(ok => { const s = net.createServer(); s.once('error', () => ok(false)); s.listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
async function running() { return (await Promise.all(Array.from({ length: 10 }, (_, i) => about(FIRST + i)))).filter(Boolean); }
async function quit(d) {
  await fetch(`http://127.0.0.1:${d.port}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${d.port}` }, body: '{}' }).catch(() => {});
  for (let i = 0; i < 20; i++) { if (await free(d.port)) return true; await wait(150); }
  return false;
}
function show(url) {
  if (process.env.LIFECYCLE_NO_BROWSER) return;
  const [cmd, args] = WIN ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }); p.on('error', () => {}); p.unref();
}
function limits(data, off) {
  // Kept with the data, because the plugin's own folder moves with every update.
  const script = path.join(data, 'usage.js');
  if (!off) { fs.mkdirSync(data, { recursive: true }); fs.copyFileSync(path.join(__dirname, 'hooks', 'usage.js'), script); }
  return execFileSync(process.execPath, [path.join(__dirname, 'install-hooks.js'), off ? '--limits-off' : '--limits'], { env: { ...process.env, LIFECYCLE_USAGE: script }, encoding: 'utf8', windowsHide: true }).trim();
}

async function run(data, words, plugin) {
  data = path.resolve(data);
  if (plugin && fs.existsSync(path.join(data, 'usage.js'))) fs.copyFileSync(path.join(__dirname, 'hooks', 'usage.js'), path.join(data, 'usage.js'));   // keep the status line's copy up to date
  const [what, more] = words;
  if (what === 'limits') return limits(data, more === 'off').replace(/^Backup: .*\n/, '');
  if (what && !['stop', 'open'].includes(what)) return 'Use /dashboard to open it, /dashboard stop to stop it, or /dashboard limits to show your plan’s limits.';
  const all = await running(), mine = all.find(d => d.background && d.data === key(data));
  if (what === 'stop') return mine ? (await quit(mine) ? 'The dashboard has stopped.' : 'The dashboard didn’t stop. Try again in a moment.') : all.length ? 'That dashboard was started from its own window. Close the window to stop it.' : 'The dashboard isn’t running.';
  if (mine && (mine.build === build() || mine.chatting)) { show(`http://localhost:${mine.port}`); return `The dashboard is open at http://localhost:${mine.port}` + (mine.build === build() ? '' : '. An update is ready: finish your chat there, then type /dashboard again.'); }
  if (mine) await quit(mine);
  let port = 0; for (let i = 0; i < 10 && !port; i++) if (await free(FIRST + i)) port = FIRST + i;
  if (!port) throw Error(`ports ${FIRST} to ${FIRST + 9} are all in use.`);
  fs.mkdirSync(data, { recursive: true });
  const log = path.join(data, 'dashboard.log'), out = fs.openSync(log, 'w');
  // It runs in its own folder, so it never holds on to the project you typed the command in.
  const env = { ...process.env, PORT: String(port), LIFECYCLE_DATA: data, LIFECYCLE_BACKGROUND: '1' };
  if (plugin) env.LIFECYCLE_PLUGIN = '1'; else delete env.LIFECYCLE_PLUGIN;
  for (const k of Object.keys(env)) if (/^CLAUDE_(PLUGIN_|PROJECT_DIR$)/.test(k)) delete env[k];
  const p = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: data, detached: true, windowsHide: true, stdio: ['ignore', out, out], env });
  p.on('error', () => {}); p.unref(); fs.closeSync(out);
  for (let i = 0; i < 60; i++) { await wait(150); if (await about(port)) { show(`http://localhost:${port}`); return `The dashboard is open at http://localhost:${port}`; } if (p.exitCode != null) break; }
  throw Error(fs.readFileSync(log, 'utf8').trim().split('\n').pop() || 'it gave no reason.');
}
const key = data => crypto.createHash('sha256').update(WIN ? data.toLowerCase() : data).digest('hex').slice(0, 12);
module.exports = { run, build, key };
if (require.main === module) {
  const args = process.argv.slice(2), at = args.find(a => a.startsWith('--data='))?.slice(7) || process.env.LIFECYCLE_DATA || path.join(__dirname, 'data');
  run(at, args.filter(a => !a.startsWith('--')), args.some(a => a.startsWith('--data='))).then(s => { console.log(s); process.exit(0); }, e => { console.error('The dashboard didn’t start: ' + e.message); process.exit(1); });
}
