// node install-hooks.js            add the dashboard's hooks to ~/.claude/settings.json
// node install-hooks.js --usage    also add a status line that shows your plan's usage (only if you have none)
// node install-hooks.js --remove   take them out again
// node install-hooks.js --limits   only the status line, or --limits-off to take it out (the plugin uses these)
// Other hooks and settings are kept. The file is backed up before each change.
const fs = require('fs'), path = require('path'), os = require('os');
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'UserPromptExpansion', 'InstructionsLoaded', 'PreToolUse',
  'PermissionRequest', 'PermissionDenied', 'PostToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop',
  'PreCompact', 'PostCompact', 'Notification', 'Stop', 'StopFailure'];
const file = process.env.CLAUDE_SETTINGS || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
const script = path.join(__dirname, 'hooks', 'emit.js').replace(/\\/g, '/');
const command = `node "${script}"`;
const remove = process.argv.includes('--remove'), limits = process.argv.includes('--limits'), limitsOff = process.argv.includes('--limits-off'), hooksToo = !limits && !limitsOff;

const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}';
const settings = JSON.parse(before.replace(/^\uFEFF/, ''));   // stops here, changing nothing, if the file is not valid
const hooks = settings.hooks ??= {};
if (hooksToo) for (const name of Object.keys(hooks)) {
  hooks[name] = hooks[name]
    .map(g => g.hooks?.some(h => h.command === command) ? { ...g, hooks: g.hooks.filter(h => h.command !== command) } : g)
    .filter(g => !g.hooks || g.hooks.length);
  if (!hooks[name].length) delete hooks[name];
}
if (!remove && hooksToo) for (const e of EVENTS) (hooks[e] ??= []).push({ hooks: [{ type: 'command', command, async: true, timeout: 10 }] });
if (!Object.keys(hooks).length) delete settings.hooks;
const usage = `node "${(process.env.LIFECYCLE_USAGE || path.join(__dirname, 'hooks', 'usage.js')).replace(/\\/g, '/')}"`;
if ((remove || limitsOff) && settings.statusLine?.command === usage) delete settings.statusLine;
if ((process.argv.includes('--usage') || limits) && !remove) {
  if (settings.statusLine && settings.statusLine.command !== usage) console.log('You already have a status line, so it was left alone.');
  else settings.statusLine = { type: 'command', command: usage };
}

const after = JSON.stringify(settings, null, 2) + '\n';
if (JSON.stringify(JSON.parse(before.replace(/^\uFEFF/, ''))) === JSON.stringify(settings)) {
  console.log('No change needed.');
} else {
  const backup = `${file}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  if (fs.existsSync(file)) { fs.copyFileSync(file, backup); console.log('Backup: ' + backup); }
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, after);
  fs.renameSync(tmp, file);
  console.log(limits ? 'Your plan’s limits will show in the status line and on the dashboard after your next prompt.' : limitsOff ? 'The status line was removed.' : remove ? 'Dashboard hooks removed.' : `Dashboard hooks added for ${EVENTS.length} events.`);
}
