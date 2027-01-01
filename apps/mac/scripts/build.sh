#!/bin/bash
set -euo pipefail

usage() {
  cat <<'WORDS'
Makes Bluebox.app and a disk image from this repository.

  apps/mac/scripts/build.sh [options]

  --sign "Developer ID Application: NAME (TEAM)"   Sign with this certificate. Without it nothing is signed with a key.
  --as-built      Take packages/*/dist and apps/console/dist as they are, without running pnpm build first.
  --download      Allow getting Node, Python and the two sound packages when they are not on this Mac.
  --node FILE     The Node program to put inside (default: the one on the path).
  --python DIR    A Python 3.12 that can be moved, as uv installs it (default: ask uv).
  --id PREFIX     The start of the app's names for macOS (default: dev.bluebox). Another one keeps a trial build apart.
  --out DIR       Where the results go (default: apps/mac/build).
WORDS
}

here=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$here/../.." && pwd)
identity=- as_built=no download=no node= python= id=dev.bluebox out=$here/build
while [ $# -gt 0 ]; do
  case $1 in
    --sign) identity=$2; shift 2 ;;
    --as-built) as_built=yes; shift ;;
    --download) download=yes; shift ;;
    --node) node=$2; shift 2 ;;
    --python) python=$2; shift 2 ;;
    --id) id=$2; shift 2 ;;
    --out) mkdir -p "$2"; out=$(cd "$2" && pwd); shift 2 ;;
    --help | -h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
stop() { printf 'No app was made: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || stop "this needs a Mac"
command -v swiftc >/dev/null || stop "this needs Xcode"
command -v uv >/dev/null || stop "this needs uv (https://docs.astral.sh/uv/)"

arch=$(uname -m)
target=$arch-apple-macos14.4
version=$(plutil -extract version raw -o - "$root/package.json")
build=$(date +%Y%m%d%H%M)
node_version=$(cat "$root/.nvmrc")
work=$(mktemp -d "${TMPDIR:-/tmp}/bluebox-mac.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

get_node() {
  [ -n "$node" ] || node=$(type -P node || true)
  if [ -n "$node" ] && [ "$("$node" --version)" = "v$node_version" ] && ! otool -L "$node" | tail -n +2 | grep -qv '^[[:space:]]*/\(System\|usr/lib\)/'; then
    node=$(readlink -f "$node")
    return
  fi
  [ "$download" = yes ] || stop "it needs Node $node_version from nodejs.org. Name it with --node, or allow --download"
  local kind=darwin-arm64
  [ "$arch" = arm64 ] || kind=darwin-x64
  local wanted
  wanted=$(sed -n "s/^ *$kind) echo \([0-9a-f]\{64\}\) ;;$/\1/p" "$root/scripts/install.sh")
  grep -q "^NODE_VERSION=$node_version$" "$root/scripts/install.sh" && [ -n "$wanted" ] || stop "scripts/install.sh has no checksum for Node $node_version"
  curl -fsSL "https://nodejs.org/dist/v$node_version/node-v$node_version-$kind.tar.gz" -o "$work/node.tar.gz"
  [ "$(shasum -a 256 "$work/node.tar.gz" | cut -d ' ' -f 1)" = "$wanted" ] || stop "the Node download does not match its checksum"
  mkdir "$work/node"
  tar -xzf "$work/node.tar.gz" -C "$work/node" --strip-components 1
  node=$work/node/bin/node
}

get_python() {
  if [ -z "$python" ]; then
    local found
    found=$(uv python find --managed-python --offline 3.12 2>/dev/null || true)
    if [ -z "$found" ]; then
      [ "$download" = yes ] || stop "it needs Python 3.12 from uv. Run: uv python install 3.12, or allow --download"
      uv python install 3.12
      found=$(uv python find --managed-python 3.12)
    fi
    python=$(dirname "$(dirname "$(readlink -f "$found")")")
  fi
  [ -x "$python/bin/python3.12" ] || stop "there is no Python 3.12 in $python"
}

put_python() {
  local place=$1 lib=$1/lib/python3.12
  mkdir -p "$place/bin" "$place/lib"
  cp "$python/bin/python3.12" "$place/bin/"
  ln -s python3.12 "$place/bin/python3"
  cp "$python/lib/libpython3.12.dylib" "$place/lib/"
  cp -R "$python/lib/python3.12" "$place/lib/"
  rm -rf "$lib"/{test,idlelib,tkinter,turtledemo,ensurepip,lib2to3,pydoc_data,site-packages,config-3.12-darwin} "$lib"/lib-dynload/_tkinter*
  local offline=--offline
  [ "$download" = no ] || offline=
  uv pip install --quiet $offline --no-deps --only-binary :all: --python "$python/bin/python3.12" --target "$lib/site-packages" -r "$here/bundle/python.txt" ||
    stop "numpy and sounddevice are not on this Mac. Allow --download"
  rm -rf "$lib/site-packages/bin"
  find "$place" -name __pycache__ -type d -prune -exec rm -rf {} +
  find "$lib/site-packages/numpy" -name tests -type d -prune -exec rm -rf {} +
  "$place/bin/python3" -m compileall -q --invalidation-mode unchecked-hash "$lib"
}

fill() {
  sed -e "s/@ID@/$id/" -e "s/@VERSION@/$version/" -e "s/@BUILD@/$build/" -e "s/@HELPER@/$helper_version/" "$1" >"$2"
  plutil -lint -s "$2"
}

make_part() {
  local name=$1 program=$2 plist=$3 source=$4 contents
  contents=$app/Contents/Helpers/$name.app/Contents
  mkdir -p "$contents/MacOS" "$contents/Resources"
  fill "$here/bundle/$plist" "$contents/Info.plist"
  cp "$work/Bluebox.icns" "$contents/Resources/"
  swiftc -O -target "$target" "$native/$source" -o "$contents/MacOS/$program"
}

put_licenses() {
  local file=$1
  {
    say "Bluebox"; say ""; cat "$root/LICENSE"
    local line; line=$(printf '%72s' '' | tr ' ' '-')
    say "$line"; say ""; say "Node.js"; say ""; cat "$(dirname "$(dirname "$node")")/LICENSE"
    say "$line"; say ""; say "Python"; say ""; cat "$python/lib/python3.12/LICENSE.txt"
    find "$app/Contents/Resources/python/lib/python3.12/site-packages" -ipath '*dist-info*' -iname 'licen[cs]e*' -type f | sort | while read -r one; do
      say "$line"; say ""; basename "$(echo "$one" | sed 's|\.dist-info.*||')"; say ""; cat "$one"
    done
    say "$line"; say ""; cat "$app/Contents/Resources/program/licenses.txt"
  } >"$file"
  rm "$app/Contents/Resources/program/licenses.txt"
}

sign() {
  if [ "$identity" = - ]; then
    codesign --force --sign - "$@" 2>/dev/null
  else
    codesign --force --sign "$identity" --options runtime --timestamp "$@"
  fi
}

sign_all() {
  local contents=$app/Contents sound=$here/bundle/sound.entitlements
  find "$contents/Resources/python" -type f \( -name '*.so' -o -name '*.dylib' \) -print0 | while IFS= read -r -d '' one; do sign "$one"; done
  sign --entitlements "$sound" -i "$id.python" "$contents/Resources/python/bin/python3.12"
  sign --entitlements "$sound" -i "$id.route" "$contents/Helpers/bluebox-audio-route"
  sign --entitlements "$sound" "$contents/Helpers/BlueboxListener.app"
  sign "$contents/Helpers/BlueboxHelper.app"
  codesign --verify --strict "$contents/Helpers/node" || stop "this Node does not carry the signature of its makers"
  sign --entitlements "$here/bundle/app.entitlements" "$app"
  codesign --verify --deep --strict "$app"
}

get_node
get_python
say "Node: $node"
say "Python: $python"

if [ "$as_built" = no ]; then
  say "Building the program and the pages"
  (cd "$root" && pnpm build)
fi

native=$root/packages/voice/native
helper_version=$(sed -n 's/^private let helperVersion = \([0-9]*\)$/\1/p' "$native/bluebox-phone-ui.swift")
app=$work/Bluebox.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Helpers" "$app/Contents/Resources"

say "Building the app"
swift build --package-path "$here" --scratch-path "$here/build/swift" -c release --triple "$arch-apple-macosx14.4" --product Bluebox
cp "$(swift build --package-path "$here" --scratch-path "$here/build/swift" -c release --triple "$arch-apple-macosx14.4" --show-bin-path)/Bluebox" "$app/Contents/MacOS/"
fill "$here/bundle/Info.plist" "$app/Contents/Info.plist"

swiftc "$here/bundle/icon/main.swift" "$here/Sources/Bluebox/Look.swift" -o "$work/icon"
"$work/icon" "$work/Bluebox.iconset"
iconutil -c icns "$work/Bluebox.iconset" -o "$work/Bluebox.icns"
cp "$work/Bluebox.icns" "$app/Contents/Resources/"

say "Building the helpers"
make_part BlueboxListener bluebox-audio-tap Listener.plist bluebox-audio-tap.swift
make_part BlueboxHelper bluebox-phone-ui Helper.plist bluebox-phone-ui.swift
swiftc -O -target "$target" "$native/bluebox-audio-route.swift" -o "$app/Contents/Helpers/bluebox-audio-route"

say "Putting the program in"
cp "$node" "$app/Contents/Helpers/node"
"$node" "$here/scripts/program.mjs" "$app/Contents/Resources/program"
cp "$here/bundle/bluebox" "$app/Contents/Resources/"
put_python "$app/Contents/Resources/python"
put_licenses "$app/Contents/Resources/licenses.txt"

say "Sealing it"
xattr -cr "$app"
sign_all

rm -rf "$out/Bluebox.app"
mv "$app" "$out/"
mkdir "$work/image"
cp -cR "$out/Bluebox.app" "$work/image/"
ln -s /Applications "$work/image/Applications"
image=$out/Bluebox-$version-$arch.dmg
hdiutil create -quiet -ov -volname Bluebox -srcfolder "$work/image" -format UDZO "$image"

say ""
say "The app:         $out/Bluebox.app ($(du -sh "$out/Bluebox.app" | cut -f 1 | tr -d ' '))"
say "The disk image:  $image ($(du -sh "$image" | cut -f 1 | tr -d ' '))"
if [ "$identity" = - ]; then
  say "It is not signed with a certificate. On another Mac, macOS will refuse to open it."
else
  codesign --sign "$identity" --timestamp "$image"
  say "Signed by $identity. Two steps are left before other people can open it, both with your own Apple account:"
  say "  xcrun notarytool submit \"$image\" --keychain-profile YOUR-PROFILE --wait"
  say "  xcrun stapler staple \"$image\""
fi
