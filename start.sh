#!/bin/sh
# Starts the dashboard on macOS or Linux: sh start.sh
cd "$(dirname "$0")" || exit 1
(sleep 1; open http://localhost:4517 2>/dev/null || xdg-open http://localhost:4517 2>/dev/null) &
exec node server.js
