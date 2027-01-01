#!/bin/bash
# spec/mac/sound.md, "Story: Speak into a call without another maker's program / One press and the Mac's password, never in a call"
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
state=${PRETEND_SOUND:-$here/state}
question=${!#}
say() { [ ! -e "$state/$1" ] || cat "$state/$1"; }
hasPart() { [ -e "$(say folder)/BlueboxSound.driver" ]; }
version() { plutil -extract CFBundleVersion raw -o - "$(say folder)/BlueboxSound.driver/Contents/Info.plist"; }

echo "$question" >>"$state/asked"
case $question in
  use) say use ;;
  running) say running ;;
  stop)
    [ ! -e "$state/may-not-stop" ] || exit 1
    echo $(($(say running) + 1)) >"$state/running"
    hasPart && echo with >>"$state/started" || echo without >>"$state/started"
    echo stopped
    ;;
  speakers)
    [ ! -e "$state/silent-after-a-start" ] || [ ! -e "$state/started" ] || exit 1
    ! hasPart || [ ! -e "$state/silent-with-version-$(version)" ] || exit 1
    if [ -s "$state/later-speakers" ] && [ -e "$state/started" ]; then say later-speakers; else say speakers; fi
    ;;
  microphone) say microphone ;;
  *) exit 2 ;;
esac
