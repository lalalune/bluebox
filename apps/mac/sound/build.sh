#!/bin/bash
set -euo pipefail

usage() {
  cat <<'WORDS'
Makes BlueboxSound.driver, the small part that lets Bluebox speak into a call. It installs nothing.

  apps/mac/sound/build.sh [options]

  --sign "Developer ID Application: NAME (TEAM)"   Sign with this certificate. Without it nothing is signed with a key.
  --out DIR       Where the result goes (default: apps/mac/build).
  --check KIND    A copy for the test host: memory (address and undefined checkers) or threads.
WORDS
}

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
identity=- out=$here/../build check=
while [ $# -gt 0 ]; do
  case $1 in
    --sign) identity=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --check) check=$2; shift 2 ;;
    --help | -h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
extra=()
case $check in
  '') ;;
  memory) extra=(-g -fsanitize=address,undefined -fno-sanitize-recover=all) ;;
  threads) extra=(-g -fsanitize=thread) ;;
  *) usage >&2; exit 2 ;;
esac

version=$(plutil -extract CFBundleVersion raw -o - "$here/Info.plist")
source="$version $(shasum -a 256 "$here/BlueboxSound.c" | cut -d ' ' -f 1)"
if [ "$(tail -n 1 "$here/versions.txt")" != "$source" ] || [ "$(plutil -extract CFBundleShortVersionString raw -o - "$here/Info.plist")" != "$version" ]; then
  echo "BlueboxSound.c is not the one of version $version, so people who have version $version would never get it." >&2
  echo "Raise both versions in Info.plist and add a line to versions.txt: ${source/#$version/$((version + 1))}" >&2
  exit 1
fi

mkdir -p "$out"
out=$(cd "$out" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/bluebox-sound.XXXXXX")
trap 'rm -rf "$work"' EXIT
part=$work/BlueboxSound.driver
mkdir -p "$part/Contents/MacOS" "$part/Contents/Resources"
cp "$here/Info.plist" "$part/Contents/"
cp "$root/LICENSE" "$part/Contents/Resources/LICENSE.txt"
cp "$here/change.sh" "$part/Contents/Resources/"
plutil -lint -s "$part/Contents/Info.plist"
xcrun clang -std=c17 -O2 -Wall -Wextra -Wconversion -Wno-four-char-constants -Werror -fvisibility=hidden -arch arm64 -arch x86_64 \
  -mmacosx-version-min=14.4 ${extra[@]+"${extra[@]}"} -bundle -framework CoreFoundation "$here/BlueboxSound.c" -o "$part/Contents/MacOS/BlueboxSound"

xattr -cr "$part"
if [ "$identity" = - ]; then
  codesign --force --sign - "$part" 2>/dev/null
else
  codesign --force --sign "$identity" --options runtime --timestamp "$part"
fi
codesign --verify --strict -R='identifier "dev.bluebox.sound"' "$part"
rm -rf "$out/BlueboxSound.driver"
mv "$part" "$out/"
echo "$out/BlueboxSound.driver"
[ "$identity" != - ] || echo "It is not signed with a certificate."
