// Works out how Claude Code is set up on this computer: where it runs, how it reaches Claude,
// and whether anything in between compresses or reroutes the traffic. Reads names, addresses and
// states only: never keys, tokens or full command lines. Only programs on this computer are contacted.
const fs = require('fs'), path = require('path'), os = require('os');
const net = require('net'), dns = require('dns').promises;
const { execFile } = require('child_process');
const setup = require('./setup');
const HOME = os.homedir(), CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, '.claude'), WIN = process.platform === 'win32';
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const list = d => { try { return fs.readdirSync(d); } catch { return []; } };

// Programs a person might be using Claude Code in, by the name of the running program.
const APPS = [[/^code( - insiders)?( helper.*)?$/i, 'VS Code'], [/^cursor/i, 'Cursor'], [/^windsurf/i, 'Windsurf'], [/^zed/i, 'Zed'], [/^(idea|pycharm|webstorm|goland|rider|clion|phpstorm|rubymine)(64)?$/i, 'JetBrains IDE'],
  [/^windowsterminal$/i, 'Windows Terminal'], [/^iterm2?/i, 'iTerm2'], [/^terminal$/i, 'Terminal'], [/^warp/i, 'Warp'], [/^wezterm/i, 'WezTerm'], [/^alacritty$/i, 'Alacritty'], [/^ghostty$/i, 'Ghostty'], [/^kitty$/i, 'kitty'], [/^gnome-terminal/i, 'GNOME Terminal'], [/^konsole$/i, 'Konsole'], [/^mintty$/i, 'Git Bash'], [/^conemu/i, 'ConEmu'], [/^sshd/i, 'Remote (SSH)'], [/^conhost$/i, 'Command window']];
const SHELLS = { powershell: 'PowerShell', pwsh: 'PowerShell', cmd: 'Command Prompt', bash: 'Bash', zsh: 'zsh', fish: 'fish', nu: 'Nushell' };
const ENTRY = { 'claude-vscode': 'VS Code extension', 'claude-desktop': 'Claude desktop app', 'claude-jetbrains': 'JetBrains plugin' };
// Tools that sit in the traffic or shrink it. `port` is where each listens unless told otherwise.
const TOOLS = [
  { name: 'Headroom', kind: 'compression proxy', about: 'Shrinks the conversation before it is sent to Claude', bin: ['headroom'], port: 8787, is: h => /headroom/i.test(h.service || ''), word: /\bheadroom\b/i },
  { name: 'LiteLLM', kind: 'gateway', about: 'Passes requests on to one or more AI providers', bin: ['litellm'], port: 4000, is: h => 'litellm_version' in h, word: /\blitellm\b/i },
  { name: 'Claude Code Router', kind: 'router', about: 'Sends requests to the model you choose', bin: ['ccr'], port: 3456, is: () => false, word: /claude-code-router/i },
  { name: 'RTK', kind: 'command output filter', about: 'Shortens what commands print before Claude reads it', bin: ['rtk'], word: /(^|[\s"'\\/])rtk(\.exe|-rewrite|["'\s]|$)/i },
];

const run = (cmd, args) => new Promise(ok => execFile(cmd, args, { windowsHide: true, timeout: 15000, maxBuffer: 8e6 }, (e, out) => ok(e ? '' : out)));
// Every running program's id, parent and name.
async function processes() {
  const out = WIN ? await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name)" }']) : await run('ps', ['-axo', 'pid=,ppid=,comm=']);
  const all = new Map();
  for (const l of out.split('\n')) { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/); if (m) all.set(+m[1], { parent: +m[2], name: path.basename(m[3].trim()).replace(/\.exe$/i, '') }); }
  return all;
}
function placeOf(pid, procs, entry) {
  const names = [];
  for (let p = procs.get(pid), i = 0; p && i < 12; p = procs.get(p.parent), i++) names.push(p.name);
  const app = names.map(n => APPS.find(a => a[0].test(n))?.[1]).find(Boolean), shell = names.slice(1).map(n => SHELLS[n.toLowerCase().replace(/^-/, '')]).find(Boolean);
  return { app: ENTRY[entry] || app || (shell ? 'Terminal' : 'Claude Code'), shell: ENTRY[entry] ? '' : shell || '', wrapped: TOOLS.find(t => t.bin.some(b => names.some(n => n.toLowerCase() === b)))?.name };
}
// Claude Code keeps a small record for each session that is open now.
function openSessions(procs) {
  return list(path.join(CLAUDE, 'sessions')).filter(f => f.endsWith('.json')).map(f => json(path.join(CLAUDE, 'sessions', f)))
    .filter(s => s?.sessionId && s.pid && (!procs.size || procs.has(s.pid)))
    .map(s => ({ id: String(s.sessionId), pid: s.pid, cwd: String(s.cwd || ''), folder: path.basename(String(s.cwd || '')), version: s.version, status: s.status, updated: s.updatedAt || 0, ...placeOf(s.pid, procs, s.entrypoint) }));
}

const isLocal = host => /^(localhost|127(\.\d+){3}|\[::1\])$/i.test(host);
const parse = u => { try { return new URL(u); } catch { return null; } };
// Where an address is: this computer, your own network, or the internet.
const isPrivate = ip => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) || /^(f[cd][0-9a-f]{2}|fe80):/i.test(ip);
async function whereIs(host) {
  host = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (isLocal(host) || host === '::1' || host === 'host.docker.internal') return 'local';
  let ip = host;
  if (!net.isIP(host)) ip = await Promise.race([dns.lookup(host).then(r => r.address, () => ''), new Promise(ok => setTimeout(ok, 1500, '').unref())]);
  if (isLocal(ip) || ip === '::1' || Object.values(os.networkInterfaces()).flat().some(n => n.address === ip)) return 'local';
  return isPrivate(ip) || (!ip && (!host.includes('.') || /\.(local|lan|home|internal)$/.test(host))) ? 'network' : 'cloud';
}
// Asks a program what it is: one on this computer, or the one on your network that your settings already use. Never one on the internet.
async function ask(origin, page, ms = 1500) {
  const u = parse(origin);
  if (!u || (await whereIs(u.hostname)) === 'cloud') return null;
  try { const r = await fetch(u.origin + page, { redirect: 'manual', signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function identify(origin) {
  const [a, b] = await Promise.all([ask(origin, '/health'), ask(origin, '/health/readiness')]);
  for (const h of [a, b]) if (h && typeof h === 'object') { const t = TOOLS.find(x => x.is(h)); if (t) return { tool: t, version: h.version || h.litellm_version || '', healthy: !/unhealthy|error/i.test(h.status || ''), upstream: parse(h.checks?.upstream?.url)?.host || '' }; }
  return null;
}
async function headroomStats(origin) {
  const s = (await ask(origin, '/stats', 4000))?.summary, c = s?.compression;
  return c ? { requests: s.api_requests, mode: s.mode, compressed: c.requests_compressed, removed: c.total_tokens_removed, before: c.total_tokens_before, saved: s.cost?.total_saved_usd } : null;
}

const onPath = names => { const ext = WIN ? ['.exe', '.cmd', '.bat', '.ps1'] : ['']; return (process.env.PATH || '').split(path.delimiter).some(d => d && names.some(n => ext.some(e => { try { return fs.statSync(path.join(d, n + e)).isFile(); } catch { return false; } }))); };

// Connected tools (MCP servers), and where each one runs.
function connectors(cwds) {
  const out = new Map(), add = (name, c, source) => {
    if (!c || typeof c !== 'object') return;
    const host = c.url && parse(c.url)?.hostname;
    out.set(name.replace(/[^\w-]/g, '_'), { name, source, where: host ? (isLocal(host) ? 'local' : 'cloud') : c.command ? 'local' : 'unknown', host: host || '' });
  };
  const main = json(CLAUDE === path.join(HOME, '.claude') ? path.join(HOME, '.claude.json') : path.join(CLAUDE, '.claude.json')) || {}, same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  for (const [n, c] of Object.entries(main.mcpServers || {})) add(n, c, 'Your settings');
  for (const cwd of cwds) {
    for (const [p, v] of Object.entries(main.projects || {})) if (same(p, cwd)) for (const [n, c] of Object.entries(v.mcpServers || {})) add(n, c, path.basename(cwd));
    if (!setup.isNetwork(cwd)) for (const [n, c] of Object.entries(json(path.join(cwd, '.mcp.json'))?.mcpServers || {})) add(n, c, path.basename(cwd));
  }
  for (const r of setup.plugins()) { const m = json(path.join(r, '.mcp.json')), name = json(path.join(r, '.claude-plugin', 'plugin.json'))?.name || path.basename(r); for (const [n, c] of Object.entries(m?.mcpServers || m || {})) add(`plugin_${name}_${n}`, c, `Plugin: ${name}`); }
  return out;
}
// Where a connector named in a session runs, if its settings weren't found.
function connector(known, id) {
  if (known.has(id)) return { id, ...known.get(id) };
  if (id.startsWith('claude_ai_')) return { id, name: id.slice(10).replace(/_/g, ' '), where: 'cloud', host: 'claude.ai', source: 'Your Claude account' };
  if (id === 'claude-in-chrome') return { id, name: 'Chrome browser', where: 'local', host: '', source: 'Claude in Chrome' };
  if (id === 'claude-artifacts') return { id, name: 'Artifacts', where: 'cloud', host: 'claude.ai', source: 'Your Claude account' };
  return { id, name: id.replace(/_/g, ' '), where: 'unknown', host: '', source: '' };
}

async function detect() {
  const procs = await processes(), running = openSessions(procs), cwds = [...new Set(running.map(r => r.cwd).filter(Boolean))];
  const user = json(path.join(CLAUDE, 'settings.json')) || {}, env = { ...process.env, ...user.env };
  const from = user.env?.ANTHROPIC_BASE_URL ? 'your settings' : process.env.ANTHROPIC_BASE_URL ? 'the environment' : '';
  const provider = env.CLAUDE_CODE_USE_BEDROCK ? ['Amazon Bedrock', 'AWS'] : env.CLAUDE_CODE_USE_VERTEX ? ['Google Vertex AI', 'Google Cloud'] : env.CLAUDE_CODE_USE_FOUNDRY ? ['Microsoft Foundry', 'Azure'] : ['Anthropic', 'api.anthropic.com'];
  const hookText = [user, ...cwds.map(c => (setup.isNetwork(c) ? null : json(path.join(c, '.claude', 'settings.json'))))].filter(Boolean).flatMap(s => Object.values(s.hooks || {}).flat().flatMap(g => (g.hooks || []).map(h => [h.command, ...(h.args || [])].join(' '))));
  const mcp = connectors(cwds);
  await Promise.all([...mcp.values()].map(async m => { if (m.host) m.where = await whereIs(m.host); }));
  const base = env.ANTHROPIC_BASE_URL && parse(env.ANTHROPIC_BASE_URL);
  let proxy = null, origin = '';
  if (base && base.hostname !== 'api.anthropic.com') {
    const who = await identify(base.origin), where = await whereIs(base.hostname), local = where === 'local';
    proxy = { name: who?.tool.name || (local ? 'Local proxy' : 'Gateway'), kind: who?.tool.kind || 'unrecognised', about: who?.tool.about || 'Requests pass through this on the way to Claude', host: base.host, where, version: who?.version || '', up: who ? who.healthy : null, from, upstream: who?.upstream || '' };
    if (who?.tool.name === 'Headroom') origin = base.origin;
  }
  const tools = [];
  for (const t of TOOLS) {
    const inUse = proxy?.name === t.name, hooked = hookText.some(c => t.word.test(c)), wrapped = running.some(r => r.wrapped === t.name), asMcp = [...mcp.keys()].some(k => t.word.test(k));
    const here = !inUse && t.port ? await identify(`http://127.0.0.1:${t.port}`) : null, up = here?.tool === t, installed = onPath(t.bin);
    if (wrapped && !proxy) { proxy = { name: t.name, kind: t.kind, about: t.about, host: up ? `127.0.0.1:${t.port}` : 'on this computer', where: 'local', version: here?.version || '', up: up || null, from: 'the program that started Claude Code', upstream: here?.upstream || '' }; if (up && t.name === 'Headroom') origin = `http://127.0.0.1:${t.port}`; }
    if (inUse || hooked || wrapped || asMcp || up || installed) tools.push({ id: 'tool-' + t.name, where: inUse ? proxy.where : 'local', via: inUse || wrapped ? 'traffic' : hooked ? 'hook' : asMcp ? 'mcp' : '', name: t.name, kind: t.kind, about: t.about, state: inUse || hooked || wrapped || asMcp ? 'in use' : up ? 'running' : 'installed',
      how: inUse || wrapped ? 'Requests to Claude pass through it' : hooked ? 'Connected with a hook' : asMcp ? 'Connected as a tool Claude can call' : up ? 'Running, but your settings don’t send requests to it' : 'On this computer, but not in use' });
  }
  if (proxy && !TOOLS.some(t => t.name === proxy.name)) tools.unshift({ id: 'tool-' + proxy.name, where: proxy.where, via: 'traffic', name: proxy.name, kind: proxy.kind, about: proxy.about, state: 'in use', how: `Requests go to ${proxy.host}. It didn’t say what it is, so it may or may not compress them` });
  const mine = [user.statusLine?.command, ...hookText].filter(Boolean), outer = parse(env.HTTPS_PROXY || env.https_proxy || '');
  return { at: Date.now(), os: { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] || process.platform, node: process.version, running, provider: { name: provider[0], host: provider[1] }, proxy, tools, network: outer ? outer.host : '', headroom: origin ? await headroomStats(origin) : null, origin,
    mcp, hooks: hookText.filter(c => !/[\\/]hooks[\\/]emit\.js/.test(c)).length, dashboard: { plugin: !!process.env.LIFECYCLE_PLUGIN, hooks: !!process.env.LIFECYCLE_PLUGIN || mine.some(c => /[\\/]hooks[\\/]emit\.js/.test(c)), usage: mine.some(c => /[\\/](hooks|prompt-lifecycle[\w-]*)[\\/]usage\.js/.test(c)), statusLine: !!user.statusLine } };
}
module.exports = { detect, ask, connector, connectors, placeOf, openSessions, headroomStats, isLocal, whereIs, TOOLS };
