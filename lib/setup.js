// Reads the hook scripts and instruction files that Claude Code is set up to use.
const fs = require('fs'), path = require('path'), os = require('os');
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const json = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
const list = d => { try { return fs.readdirSync(d); } catch { return []; } };
const isNetwork = p => /^[\\/]{2}/.test(p);        // opening a network path could send your Windows sign-in to another machine

function describe(code) {
  const out = [];
  for (const raw of code.split('\n').slice(0, 60)) {
    const l = raw.trim();
    if (l.startsWith('#!') || (!l && !out.length) || /^(@echo|'use strict'|"use strict"|set -)/i.test(l)) continue;
    const m = l.match(/^(?:\/\/+|#+|\*|\/\*+|"""|'''|::|rem\b)\s?(.*?)(?:\*\/|"""|''')?$/i);
    if (!m) break;
    if (m[1].trim()) out.push(m[1].trim());
  }
  return out.join(' ').slice(0, 700);
}
// The folder of each installed plugin.
function plugins() {
  const synced = path.join(CLAUDE, 'plugins', 'synced');
  const roots = list(synced).flatMap(a => list(path.join(synced, a)).map(b => path.join(synced, a, b)));
  for (const l of Object.values(json(path.join(CLAUDE, 'plugins', 'installed_plugins.json'))?.plugins || {})) for (const i of [].concat(l)) if (i.installPath) roots.push(i.installPath);
  return [...new Set(roots)];
}
function hooks(cwd) {
  const out = [];
  const take = (config, source, root) => {
    for (const [event, groups] of Object.entries(config?.hooks || {})) for (const g of [].concat(groups || [])) for (const h of g.hooks || []) {
      const command = (h.command && [h.command, ...(h.args || [])].join(' ')) || h.url || h.prompt || h.type || '', x = { event, matcher: g.matcher || '', source, command, kind: h.type, ours: /[\\/]hooks[\\/]emit\.js/.test(command) };
      const full = [command, ...(h.args || [])].join(' ').replaceAll('${CLAUDE_PLUGIN_ROOT}', root || '').replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, cwd || '').replace(/(^|["'\s])~(?=[\\/])/g, (_, a) => a + os.homedir());
      const m = h.type === 'command' && full.match(/"([^"]+\.(?:[cm]?js|ts|py|sh|ps1|rb|cmd|bat))"|((?:[A-Za-z]:|[\\/.])?[^\s"']+\.(?:[cm]?js|ts|py|sh|ps1|rb|cmd|bat))/);
      if (m) {
        let f = m[1] || m[2];
        if (process.platform === 'win32') f = f.replace(/^\/([a-z])\//i, '$1:/');
        if (!path.isAbsolute(f)) f = path.join(cwd || '.', f);
        if (!isNetwork(f)) try { const code = fs.readFileSync(f, 'utf8'); x.file = path.normalize(f); x.about = describe(code); x.code = code.slice(0, 40000); } catch { x.missing = f; }
      }
      out.push(x);
    }
  };
  take(json(path.join(CLAUDE, 'settings.json')), 'Your settings');
  if (cwd) for (const f of ['settings.json', 'settings.local.json']) { const p = path.join(cwd, '.claude', f); if (path.dirname(p) !== CLAUDE) take(json(p), 'Project settings'); }
  for (const r of plugins()) take(json(path.join(r, 'hooks', 'hooks.json')), `Plugin: ${json(path.join(r, '.claude-plugin', 'plugin.json'))?.name || path.basename(r)}`, r);
  return out;
}
// The places Claude Code looks for instructions, and whether there is a file there now.
function instructions(cwd, project) {
  const out = [{ name: 'Global CLAUDE.md', about: 'Yours, for every project', path: path.join(CLAUDE, 'CLAUDE.md') }];
  if (cwd && !isNetwork(cwd)) {
    out.push({ name: 'Project CLAUDE.md', about: 'For this project, shared with others', path: path.join(cwd, 'CLAUDE.md') }, { name: 'Project .claude/CLAUDE.md', about: 'Another place for the same thing', path: path.join(cwd, '.claude', 'CLAUDE.md'), minor: true },
      { name: 'CLAUDE.local.md', about: 'For this project, just you', path: path.join(cwd, 'CLAUDE.local.md') }, { name: 'AGENTS.md', about: 'Instructions shared with other AI tools', path: path.join(cwd, 'AGENTS.md'), minor: true });
    for (let d = path.dirname(cwd); d !== path.dirname(d); d = path.dirname(d)) out.push({ name: `CLAUDE.md in ${path.basename(d)}`, about: 'From a parent folder', path: path.join(d, 'CLAUDE.md'), minor: true });
    for (const f of list(path.join(cwd, '.claude', 'rules'))) if (f.endsWith('.md')) out.push({ name: `Rule: ${f}`, about: 'A project rule', path: path.join(cwd, '.claude', 'rules', f) });
  }
  out.push({ name: 'Memory index', about: 'What Claude has saved about this project', path: path.join(CLAUDE, 'projects', project, 'memory', 'MEMORY.md') });
  return out.map(x => ({ ...x, exists: fs.existsSync(x.path) })).filter(x => x.exists || !x.minor);
}
module.exports = { plugins, hooks, instructions, isNetwork, describe };
