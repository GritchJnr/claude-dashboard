// Claude Code hook: opens the dashboard when you type /dashboard.
// It answers the command itself, so nothing is sent to Claude and no tokens are used.
const fs = require('fs'), path = require('path');
let input = {}; try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { /* handled below */ }
const name = String(input.command_name || '');
// Another plugin or skill may also be called dashboard. If this one isn't clearly meant, leave it alone.
if (!process.env.CLAUDE_PLUGIN_DATA || !/^(prompt-lifecycle:)?dashboard$/.test(name) || (input.command_source && input.command_source !== 'plugin')) process.exit(0);
const { run } = require(path.join(__dirname, '..', 'open.js'));
run(process.env.CLAUDE_PLUGIN_DATA, String(input.command_args || '').trim().split(/\s+/).filter(Boolean), true)
  .catch(e => 'The dashboard didn’t start: ' + e.message)
  .then(said => { process.stdout.write(JSON.stringify({ decision: 'block', reason: said, hookSpecificOutput: { hookEventName: 'UserPromptExpansion', suppressOriginalPrompt: true } }), () => process.exit(0)); });
