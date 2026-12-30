@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Humanoit - Set Up Cloth Baking
pushd "%~dp0" || exit /b 1
if not exist "bin\node.exe" goto incomplete
if not exist "companion\windows\setup.mjs" goto incomplete
echo This optional step downloads Python, NeDO cloth solvers and their dependencies.
echo It requires Git and uv. See README.txt.
echo.
"%SystemRoot%\System32\choice.exe" /M "Set up cloth baking for your user account"
if not "%errorlevel%"=="1" goto cancel

"bin\node.exe" "companion\windows\setup.mjs"
set "code=%errorlevel%"
pause
popd
exit /b %code%

:incomplete
echo Select Extract All on the original ZIP, then run setup from the extracted folder.
pause
:cancel
popd
exit /b 1
