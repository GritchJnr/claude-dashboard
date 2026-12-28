@echo off
cd /d "%~dp0"
start "" http://localhost:4517
node server.js
pause
