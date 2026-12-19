@echo off
cd /d "%~dp0"
echo Starting FitCount AI on http://localhost:8080 ...
start "" "http://localhost:8080"
node server.js
pause
