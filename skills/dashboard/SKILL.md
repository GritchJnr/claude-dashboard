---
name: dashboard
description: Open or stop the Prompt lifecycle dashboard, a local web page showing what Claude Code does with each prompt. Use when the user asks to open, start, show or stop the dashboard, or to turn its plan limits on or off.
argument-hint: "[stop | limits | limits off]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/open.js" *) PowerShell(node "${CLAUDE_PLUGIN_ROOT}/open.js" *)
---

Run one of these, then tell the user what it printed in one short sentence. Do nothing else.

- Open the dashboard: `node "${CLAUDE_PLUGIN_ROOT}/open.js" "--data=${CLAUDE_PLUGIN_DATA}"`
- Stop it: add `stop` to the end.
- Show plan limits (adds a status line to the user's settings, so only when they ask for it): add `limits`.
- Take that status line out again: add `limits off`.
