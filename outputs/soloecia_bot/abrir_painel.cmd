@echo off
cd /d "%~dp0"
start "" "http://127.0.0.1:17890"
if exist "C:\Users\comer\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" (
  "C:\Users\comer\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" "%~dp0painel_server.js"
) else (
  node "%~dp0painel_server.js"
)
pause
