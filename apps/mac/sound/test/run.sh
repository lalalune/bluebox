#!/bin/bash
set -euo pipefail

# Builds the sound part and tries it in a test program: plain, as an Intel program, with checkers for memory and for threads, and for leaks.
# Nothing is installed and no sound device of this Mac is used.

here=$(cd "$(dirname "$0")" && pwd)
seconds=${1:-3}
work=$(mktemp -d "${TMPDIR:-/tmp}/bluebox-sound-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
work=$(cd "$work" && pwd)

headers=$(xcrun --show-sdk-path)/System/Library/Frameworks/CoreAudio.framework/Headers
cat "$headers"/{AudioHardwareBase,AudioHardware,AudioHardwareDeprecated,AudioServerPlugIn}.h | grep -oE "= *'[^']{4}'" | sed -E "s/^= *//; s/$/,/" | sort -u >"$work/selectors.h"
echo "'bbct'," >>"$work/selectors.h"

try() {
  local name=$1 arch=$2 check=$3 flags=()
  shift 3
  case $check in
    memory) flags=(-g -fsanitize=address,undefined -fno-sanitize-recover=all) ;;
    threads) flags=(-g -fsanitize=thread) ;;
  esac
  mkdir "$work/$name"
  "$here/../build.sh" --out "$work/$name" ${check:+--check "$check"} >/dev/null
  xcrun clang -arch "$arch" -mmacosx-version-min=14.4 -dynamiclib "$here/clock.c" -install_name "$work/$name/clock.dylib" -o "$work/$name/clock.dylib"
  xcrun clang -std=c17 -O1 -Wall -Wextra -Wno-four-char-constants -Wno-multichar -Wno-nonnull -Werror ${flags[@]+"${flags[@]}"} -arch "$arch" -mmacosx-version-min=14.4 -I "$work" \
    -framework CoreFoundation "$here/host.c" "$work/$name/clock.dylib" -o "$work/$name/host"
  codesign --force --sign - --entitlements "$here/leaks.entitlements" "$work/$name/host" 2>/dev/null
  echo "== $name"
  "$@" "$work/$name/host" "$work/$name/BlueboxSound.driver" "$seconds"
}

try plain "$(uname -m)" ''
! arch -x86_64 /usr/bin/true 2>/dev/null || [ "$(uname -m)" != arm64 ] || try intel x86_64 ''
try memory "$(uname -m)" memory
try threads "$(uname -m)" threads
try leaks "$(uname -m)" '' leaks --quiet --atExit --
echo "all of it passed"
