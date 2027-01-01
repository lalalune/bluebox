#!/usr/bin/env bash
set -euo pipefail

# Without an option this sets up only the bridge to your own phone line: a little sound software and the Mac helpers.
# The voice, the ears and the brain are hosted. --local also installs the engines for this computer, for developers.
REBUILD_HELPER=0
LOCAL_ENGINES=0
for arg in "$@"; do
  case "$arg" in
    --rebuild-helper)
      REBUILD_HELPER=1
      ;;
    --local)
      LOCAL_ENGINES=1
      ;;
    *)
      printf 'Unknown argument: %s\nUsage: %s [--local] [--rebuild-helper]\n' "$arg" "$0" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_DIR="${BLUEBOX_DATA_DIR:-$HOME/.bluebox}"
VENV_DIR="${BLUEBOX_VENV_DIR:-$DATA_DIR/venv}"
BIN_DIR="$DATA_DIR/bin"
PYTHON_BIN="$VENV_DIR/bin/python"

# With your own certificate (BLUEBOX_SIGN_ID) macOS keeps its yes over a new build. Without one it asks again.
sign_app() {
  command -v codesign >/dev/null 2>&1 || return 0
  codesign --force --sign "${BLUEBOX_SIGN_ID:--}" "$1" >/dev/null 2>&1 || printf '[bluebox] Warning: signing failed for %s.\n' "$1" >&2
}

umask 077
mkdir -p "$DATA_DIR" "$BIN_DIR" "$DATA_DIR/voices" "$DATA_DIR/state"

if ! command -v uv >/dev/null 2>&1; then
  printf 'Error: uv is required to set up the sound bridge (https://docs.astral.sh/uv/).\n' >&2
  exit 1
fi

if [[ ! -x "$PYTHON_BIN" ]]; then
  printf '[bluebox] Creating Python 3.12 venv at %s\n' "$VENV_DIR"
  uv venv --python 3.12 "$VENV_DIR"
else
  printf '[bluebox] Reusing existing venv at %s\n' "$VENV_DIR"
fi

OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"

printf '[bluebox] Installing the sound bridge (no models)...\n'
uv pip install --python "$PYTHON_BIN" "numpy>=1.26.0" "sounddevice>=0.5.0"

install_local_engines() {
  printf '[bluebox] Installing core local voice stack (FastAPI, ONNX Runtime, Kokoro-82M, Faster-Whisper)...\n'
  uv pip install --python "$PYTHON_BIN" \
    "fastapi>=0.115.0" \
    "uvicorn[standard]>=0.32.0" \
    "websockets>=13.0" \
    "python-multipart>=0.0.12" \
    "numpy>=1.26.0" \
    "sounddevice>=0.5.0" \
    "soundfile>=0.13.0" \
    "onnxruntime>=1.19.0" \
    "kokoro-onnx==0.6.1" \
    "faster-whisper>=1.1.0"

  printf '[bluebox] Installing Paradee-8M-v1.3 (ONNX int8 TTS + word timestamps + misaki en_core_web_sm)...\n'
  uv pip install --python "$PYTHON_BIN" \
    "git+https://github.com/sahilmahendrakar/paradee.git@2de547e45da92840a636c499eb0782e988be1e47" \
    "https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl"

  KOKORO_DIR="${BLUEBOX_KOKORO_DIR:-$DATA_DIR/models/kokoro}"
  if [[ -z "${BLUEBOX_KOKORO_DIR:-}" && -f "$HOME/.cache/kokoro-onnx/voices-v1.0.bin" ]]; then
    KOKORO_DIR="$HOME/.cache/kokoro-onnx"
  fi
  "$SCRIPT_DIR/fetch-kokoro.sh" "$KOKORO_DIR"

  if [[ "$OS_NAME" == "Darwin" && "$ARCH_NAME" == "arm64" ]]; then
    printf '[bluebox] Apple Silicon detected — installing MLX + Phonon-2 STT stack...\n'
    uv pip install --python "$PYTHON_BIN" --no-deps "fermion-research==0.2.15"
    uv pip install --python "$PYTHON_BIN" \
      "mlx==0.33.0" \
      "mlx-audio==0.6.9" \
      "mlx-lm==0.32.2" \
      "transformers==5.27.1" \
      "scipy>=1.14.0" \
      "zstandard>=0.23.0" \
      "huggingface-hub>=0.25.0"

    CLONE_MODEL="${BLUEBOX_CLONE_MODEL:-mlx-community/pocket-tts}"
    if [[ "${BLUEBOX_INSTALL_CLONE_MODEL:-1}" != "0" && "$CLONE_MODEL" != "none" && "$CLONE_MODEL" != "off" ]]; then
      printf '[bluebox] Pre-caching local MLX zero-shot voice cloning model (%s)...\n' "$CLONE_MODEL"
      "$PYTHON_BIN" - "$CLONE_MODEL" <<'PY'
import sys
from mlx_audio.tts.utils import get_model_path
model_id = sys.argv[1]
path = get_model_path(model_id)
print(f"  [ok] cached {model_id} -> {path}")
PY
    fi
  fi

  printf '[bluebox] Verifying installed Python modules...\n'
  "$PYTHON_BIN" - <<'PY'
import importlib
for mod in ("fastapi", "uvicorn", "websockets", "numpy", "soundfile", "onnxruntime", "kokoro_onnx", "paradee", "faster_whisper"):
    try:
        importlib.import_module(mod)
        print(f"  [ok] {mod}")
    except Exception as exc:
        print(f"  [missing] {mod}: {exc}")
for mod in ("mlx", "fermion", "mlx_audio"):
    try:
        importlib.import_module(mod)
        print(f"  [ok] {mod} (Apple Silicon MLX)")
    except Exception:
        pass
try:
    from huggingface_hub import try_to_load_from_cache
    cfg = try_to_load_from_cache("mlx-community/pocket-tts", "config.json")
    if isinstance(cfg, str):
        print("  [ok] mlx-community/pocket-tts cached (lazy-load local voice cloning)")
except Exception:
    pass
PY

  if ! command -v fluidaudiocli >/dev/null 2>&1 && [[ ! -x "$BIN_DIR/fluidaudiocli" ]]; then
    printf '[bluebox] Parakeet-v3 is not installed (it needs the separate fluidaudiocli program from https://github.com/FluidInference/FluidAudio).\n'
    printf '          Bluebox listens with Phonon-2 on Apple Silicon and with Faster-Whisper elsewhere.\n'
  fi
}

if [[ "$LOCAL_ENGINES" == "1" ]]; then
  install_local_engines
fi

if [[ "$OS_NAME" == "Darwin" ]]; then
  if command -v swiftc >/dev/null 2>&1; then
    printf '[bluebox] Compiling native CoreAudio & BlueboxHelper.app AX helpers into %s...\n' "$BIN_DIR"
    # The listener is a small app of its own: macOS asks once, in its name, whether it may hear the call.
    LISTENER_APP="$DATA_DIR/BlueboxListener.app"
    rm -rf "$LISTENER_APP" "$BIN_DIR/bluebox-audio-tap"
    mkdir -p "$LISTENER_APP/Contents/MacOS"
    cat >"$LISTENER_APP/Contents/Info.plist" <<'LISTENER'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>bluebox-audio-tap</string>
  <key>CFBundleIdentifier</key>
  <string>dev.bluebox.listener</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Bluebox</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSAudioCaptureUsageDescription</key>
  <string>Bluebox listens to your phone calls, so that the AI can answer. It hears only the call.</string>
</dict>
</plist>
LISTENER
    swiftc -O "$SCRIPT_DIR/bluebox-audio-tap.swift" -o "$LISTENER_APP/Contents/MacOS/bluebox-audio-tap"
    chmod 700 "$LISTENER_APP/Contents/MacOS/bluebox-audio-tap"
    sign_app "$LISTENER_APP"
    ln -s "$LISTENER_APP/Contents/MacOS/bluebox-audio-tap" "$BIN_DIR/bluebox-audio-tap"
    swiftc -O "$SCRIPT_DIR/bluebox-audio-route.swift" -o "$BIN_DIR/bluebox-audio-route"

    HELPER_APP="$DATA_DIR/BlueboxHelper.app"
    HELPER_VERSION="$(sed -n 's/^private let helperVersion = \([0-9]*\)$/\1/p' "$SCRIPT_DIR/bluebox-phone-ui.swift")"
    if [[ "$REBUILD_HELPER" == "1" || ! -x "$HELPER_APP/Contents/MacOS/bluebox-phone-ui" ]]; then
      mkdir -p "$HELPER_APP/Contents/MacOS"
      cat >"$HELPER_APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>bluebox-phone-ui</string>
  <key>CFBundleIdentifier</key>
  <string>dev.bluebox.helper</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>BlueboxHelper</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>$HELPER_VERSION</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
PLIST
      swiftc -O "$SCRIPT_DIR/bluebox-phone-ui.swift" -o "$HELPER_APP/Contents/MacOS/bluebox-phone-ui"
      chmod 700 "$HELPER_APP/Contents/MacOS/bluebox-phone-ui"
      sign_app "$HELPER_APP"
      # macOS holds its yes for the old build, and switching that off and on does not help the new one. So it asks afresh.
      if [[ "$REBUILD_HELPER" == "1" && "$DATA_DIR" == "$HOME/.bluebox" ]]; then tccutil reset Accessibility dev.bluebox.helper >/dev/null 2>&1 || true; fi
      rm -f "$BIN_DIR/bluebox-phone-ui"
      ln -s "$HELPER_APP/Contents/MacOS/bluebox-phone-ui" "$BIN_DIR/bluebox-phone-ui"
    else
      printf '[bluebox] Preserving existing %s (keeps macOS Accessibility TCC grant; pass --rebuild-helper to rebuild).\n' "$HELPER_APP"
      INSTALLED_HELPER="$("$HELPER_APP/Contents/MacOS/bluebox-phone-ui" doctor 2>/dev/null | sed -n 's/.*"version":\([0-9]*\).*/\1/p' || true)"
      if [[ "${INSTALLED_HELPER:-1}" -lt "$HELPER_VERSION" ]]; then
        printf '[bluebox] This BlueboxHelper is from an older Bluebox. It cannot close the Call banner when you press stop, so Bluebox starts no calls from this Mac with it.\n'
        printf '          Build it again with:\n            bash "%s/setup-voice-env.sh" --rebuild-helper\n' "$SCRIPT_DIR"
        printf '          Then switch BlueboxHelper on under System Settings, Privacy & Security, Accessibility.\n'
      fi
    fi
    chmod 700 "$BIN_DIR/bluebox-audio-route"
  else
    printf '[bluebox] Warning: swiftc not found; skipping native CoreAudio helper compilation.\n' >&2
  fi
fi

printf '[bluebox] The sound bridge is set up.\n'
if [[ "$LOCAL_ENGINES" == "1" ]]; then
  printf 'Start Bluebox with the engines on this computer:\n  pnpm bluebox serve --local --spawn-voice\n'
elif [[ -z "${BLUEBOX_COMMAND:-}" ]]; then
  printf 'Enter your Bluebox key once, then start Bluebox:\n  pnpm bluebox key add\n  pnpm bluebox serve\n'
fi
