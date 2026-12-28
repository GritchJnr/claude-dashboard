// Claude Code hook: notes that a lifecycle event happened, in data/events/<session>.jsonl.
// Stores names, ids and file paths only, never prompt text or file contents.
// Prints nothing and always exits 0, so it cannot change what Claude does.
const at = Date.now();
const fs = require('fs'), path = require('path');
try {
  const i = JSON.parse(fs.readFileSync(0, 'utf8'));
  const id = String(i.session_id || '').replace(/[^\w-]/g, '');
  if (id) {
    const out = { ts: at };
    for (const k of ['hook_event_name', 'prompt_id', 'tool_name', 'tool_use_id', 'agent_id', 'agent_type',
      'file_path', 'memory_type', 'load_reason', 'trigger_file_path', 'parent_file_path', 'trigger', 'source',
      'notification_type', 'error', 'command_name']) {
      if (typeof i[k] === 'string') out[k] = i[k].slice(0, 500);
    }
    const dir = path.join(process.env.LIFECYCLE_DATA || process.env.CLAUDE_PLUGIN_DATA || path.join(__dirname, '..', 'data'), 'events');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, id + '.jsonl'), JSON.stringify(out) + '\n');
  }
} catch { /* the dashboard must never get in Claude's way */ }
