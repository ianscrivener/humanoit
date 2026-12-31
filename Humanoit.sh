#!/bin/sh
# Some Linux file managers run executable files without a terminal.
cd "$(dirname "$0")" || exit 1
if [ ! -t 0 ]; then
  if command -v xdg-terminal-exec >/dev/null; then exec xdg-terminal-exec sh "$PWD/Humanoit.sh"; fi
  if command -v gnome-terminal >/dev/null; then exec gnome-terminal -- sh "$PWD/Humanoit.sh"; fi
  if command -v x-terminal-emulator >/dev/null; then exec x-terminal-emulator -e sh "$PWD/Humanoit.sh"; fi
  echo 'Choose Run in Terminal or run sh Humanoit.sh in this folder.' >&2
  exit 1
fi
if ! command -v node >/dev/null; then
  echo 'Please install Node.js 24 with npm from https://nodejs.org/ and open Humanoit.sh again.'
elif node scripts/launch-editor.mjs; then
  exit 0
fi
printf 'Press Enter to close.'
read -r answer
exit 1
