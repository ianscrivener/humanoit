@echo off
setlocal DisableDelayedExpansion
title Humanoit
pushd "%~dp0" || goto failed
where.exe node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24 with npm from https://nodejs.org/ and open Humanoit.cmd again.
  goto failed
)
node.exe scripts\launch-editor.mjs
if errorlevel 1 goto failed
popd
exit /b 0
:failed
pause
exit /b 1
