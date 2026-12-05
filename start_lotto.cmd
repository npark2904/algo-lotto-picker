@echo off
cd /d "%~dp0"
if not exist "dist\index.html" (
  echo Building production bundle...
  call npm.cmd run build
)
node "server\index.mjs" --open-app --auto-exit
