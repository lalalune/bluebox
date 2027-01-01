#!/bin/bash
set -euo pipefail

# Starts a built app with a data folder of its own, takes two pictures of its window, kills its program once, and quits it.
# It calls nobody and leaves ~/.bluebox alone. Build the app with another --id, so macOS keeps it apart from a real one.

app=${1:?Name the app: apps/mac/scripts/try.sh <Bluebox.app> <folder for the pictures> [port]}
pictures=${2:?Name a folder for the pictures}
port=${3:-5460}
mkdir -p "$pictures"
id=$(plutil -extract CFBundleIdentifier raw -o - "$app/Contents/Info.plist")
case $id in dev.bluebox.mac | "" | *[!a-z.]*) false ;; esac || { echo "Build a trial app first: build.sh --id dev.bluebox.trial" >&2; exit 2; }
! nc -z 127.0.0.1 "$port" || { echo "Port $port is taken" >&2; exit 2; }
data=$(mktemp -d "${TMPDIR:-/tmp}/bluebox-try.XXXXXX")
pid=

child() { plutil -extract program.pid raw -o - "$data/mac-app.json" 2>/dev/null || true; }
answers() { curl -fs -m 2 -o /dev/null "http://127.0.0.1:$port/health"; }
until_so() {
  local words=$1 end=$((SECONDS + $2)); shift 2
  until "$@"; do
    [ $SECONDS -lt $end ] || { echo "FAILED: $words" >&2; tail -n 20 "$data/logs/mac-app.log" >&2 || true; exit 1; }
    sleep 0.2
  done
  echo "ok: $words"
}
gone() { ! kill -0 "$1" 2>/dev/null; }
other_child() { local now; now=$(child); [ -n "$now" ] && [ "$now" != "$1" ] && answers; }
clean() {
  for one in "$pid" "$(child)"; do [ -z "$one" ] || kill -9 "$one" 2>/dev/null || true; done
  rm -rf "$data"
  defaults delete "$id" 2>/dev/null || true
  rm -rf "$HOME/Library/WebKit/$id" "$HOME/Library/Caches/$id" "$HOME/Library/HTTPStorages/$id"
}
trap clean EXIT

start() {
  rm -f "$1"
  open -g -n "$app" --args --data-dir "$data" --port "$port" --picture "$1"
  until_so "the app runs" 20 find_app
}
find_app() { pid=$(pgrep -f "MacOS/Bluebox --data-dir $data " || true); [ -n "$pid" ]; }

start "$pictures/get-ready.png"
until_so "the program answers" 60 answers
until_so "a picture of the first window" 30 test -s "$pictures/get-ready.png"
first=$(child)
kill -9 "$first"
until_so "it comes back after its program died" 60 other_child "$first"
second=$(child)
kill -TERM "$pid"
until_so "the app quits" 40 gone "$pid"
until_so "its program is gone too" 5 gone "$second"

plutil -replace gettingReadyLater -bool true "$data/mac-app.json"
start "$pictures/page.png"
until_so "it starts again" 60 answers
until_so "a picture of the pages" 30 test -s "$pictures/page.png"
second=$(child)
kill -TERM "$pid"
until_so "the app quits again" 40 gone "$pid"
until_so "nothing is left" 5 gone "$second"
stat -f 'rights of %N: %Sp' "$data" "$data/mac-app.json" "$data/console-key" "$data/logs/mac-app.log" | sed "s|$data|data|"
