#!/bin/bash
# spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
set -euo pipefail
PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 022

change=$1 folder=$2 brought=$3 rule=$4 person=$5
shift 5
service=("$@")
place=$folder/BlueboxSound.driver
patience=15 didNotWork=1 inACall=3 noAnswer=4 needsARestart=5

isTheRealMac() { [ "$folder" = /Library/Audio/Plug-Ins/HAL ]; }
isTheRealMac || patience=${PRETEND_PATIENCE:-$patience}
isThere() { [ -e "$place" ] || [ -L "$place" ]; }

ask() {
  if isTheRealMac; then
    sudo -u "#$person" "${service[@]}" "$1" 2>/dev/null </dev/null || true
  else
    "${service[@]}" "$1" 2>/dev/null </dev/null || true
  fi
}
running() { if isTheRealMac; then pgrep -x coreaudiod || true; else ask running; fi; }
stopSound() { if isTheRealMac; then killall coreaudiod 2>/dev/null; else [ "$(ask stop)" = stopped ]; fi; }

isAsBefore() {
  local now
  now=$(ask speakers)
  [ -n "$now" ] && { [ -z "$speakers" ] || [ "$now" = "$speakers" ] || { [ "$speakers" = wireless ] && [ "$now" != none ]; }; }
}

startsAgain() {
  local before now until=$((SECONDS + patience))
  before=$(running)
  stopSound || return 0
  while [ "$SECONDS" -lt "$until" ]; do
    now=$(running)
    if [ -n "$now" ] && [ "$now" != "$before" ] && isAsBefore && sleep 1 && [ "$(running)" = "$now" ] && isAsBefore; then return 0; fi
    sleep 0.2
  done
  return 1
}

putTheOldOneBack() { if [ -e "$next/old" ] || [ -L "$next/old" ]; then mv "$next/old" "$place"; fi; }

tidy() {
  [ "$change" = remove ] || isThere || putTheOldOneBack
  rm -rf "$next"
}

makeRoom() {
  mkdir -p "$folder"
  rm -rf "$folder"/.bluebox.??????
  next=$(mktemp -d "$folder/.bluebox.XXXXXX")
  trap tidy EXIT
}

add() {
  makeRoom
  cp -RX "$brought" "$next/new"
  [ -z "$(find "$next/new" ! -type f ! -type d)" ]
  chmod -R u=rwX,go=rX "$next/new"
  codesign --verify --strict -R="$rule" "$next/new"
  speakers=$(ask speakers)
  [ -n "$speakers" ] || exit "$noAnswer"
  case $(ask use) in
    free | recording*) ;;
    call*) exit "$inACall" ;;
    *) exit "$noAnswer" ;;
  esac
  ! isThere || mv "$place" "$next/old"
  if mv "$next/new" "$place" && startsAgain; then exit 0; fi
  rm -rf "$place"
  putTheOldOneBack
  startsAgain || exit "$needsARestart"
  exit "$didNotWork"
}

remove() {
  makeRoom
  isThere || exit 0
  speakers=$(ask speakers)
  case $(ask use) in
    free | recording*) ask microphone >/dev/null ;;
    call*) exit "$inACall" ;;
    *) rm -rf "$place" && exit "$needsARestart" ;;
  esac
  rm -rf "$place"
  startsAgain || startsAgain || exit "$needsARestart"
}

case $change in
  add) add ;;
  remove) remove ;;
  *) exit "$didNotWork" ;;
esac
