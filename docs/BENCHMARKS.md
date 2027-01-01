# Speed of the Old Local Engines

**These numbers are about the earlier engines that run on your own computer. Bluebox does not use them any more, unless a developer asks for them with `--local`.** The voice, the ears and the brain are hosted now ([how](HOSTING_AND_TIERS.md)). Nobody has measured those with real keys yet, so this page says nothing about how fast a call answers today.

The local engines were measured live on December 1, 2026 with `packages/voice/native/bench_voice.py`. If you change one of them, or how sound is routed for it, run `python3 packages/voice/native/bench_voice.py --markdown` again and paste the result into [`.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md).

## How to Reproduce

A normal install does not have these engines. Get them with `bash packages/voice/native/setup-voice-env.sh --local` (about 4 GB), start Bluebox with `pnpm bluebox serve --local --spawn-voice`, then run:

```sh
python3 packages/voice/native/bench_voice.py --markdown
```

Or target a specific endpoint or iteration count directly:

```sh
python3 packages/voice/native/bench_voice.py --url http://127.0.0.1:4290 --runs 5 --markdown
```

---

### Voice Benchmark Evidence (`2026-12-01T23:11:50Z`)
- **Hardware:** Apple M5 Pro (arm64) · 48 GB RAM · macOS 26.6.2
- **Endpoint:** `http://127.0.0.1:4290` (`5` warm runs per row after warmup, at most `3` for `parakeet-v3`, `ProcessType=Interactive` LaunchAgent)

#### Text-to-Speech (TTS)
| Model | Voice | Audio | Median | Min / Max | Client RTT | Speed |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `paradee-8m` | `af_heart` | 5.30s | **84.0 ms** | 82.0 / 94.0 ms | 85.2 ms | **63.1x RT** |
| `paradee-8m` | `bf_isabella` | 5.35s | **84.0 ms** | 83.0 / 86.0 ms | 85.4 ms | **63.7x RT** |
| `paradee-8m` | `am_puck` | 5.15s | **96.0 ms** | 85.0 / 125.0 ms | 97.2 ms | **53.6x RT** |
| `paradee-8m` | `bm_fable` | 5.40s | **94.0 ms** | 91.0 / 98.0 ms | 94.7 ms | **57.4x RT** |
| `paradee-8m` | `ff_siwis` | 4.17s | **71.0 ms** | 69.0 / 74.0 ms | 72.1 ms | **58.8x RT** |
| `paradee-8m` | `em_alex` | 3.10s | **33.0 ms** | 32.0 / 34.0 ms | 34.2 ms | **93.9x RT** |
| `kokoro-82m` | `af_heart` | 4.59s | **709.0 ms** | 688.0 / 732.0 ms | 710.7 ms | **6.5x RT** |
| `kokoro-82m` | `bf_isabella` | 4.44s | **826.0 ms** | 804.0 / 833.0 ms | 827.4 ms | **5.4x RT** |
| `kokoro-82m` | `am_puck` | 4.69s | **944.0 ms** | 805.0 / 1009.0 ms | 945.1 ms | **5.0x RT** |
| `pocket-tts (clone)` | `ephemeral zero-shot` *(first encode 1533.0 ms)* | 4.32s | **413.0 ms** | 405.0 / 476.0 ms | 414.4 ms | **10.5x RT** |

#### Speech-to-Text (STT)
| Model | Input | Audio | Median | Min / Max | Client RTT | Speed | Transcript |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| `phonon-2` | paradee-8m wav | 5.30s | **47.4 ms** | 46.5 / 55.6 ms | 53.7 ms | **111.7x RT** | `Bluebox local voice synthesis, and transcription benchmark on Apple Silicon.` |
| `faster-whisper` | paradee-8m wav | 5.30s | **318.8 ms** | 276.4 / 401.0 ms | 323.3 ms | **16.6x RT** | `Blue Box Local Voice Synthesis, and transcription benchmark on Apple Silicon.` |
| `parakeet-v3` | paradee-8m wav | 5.30s | **275.6 ms** | 267.4 / 285.9 ms | 281.7 ms | **19.2x RT** | `BlueBox Local Voice Synthesis, and Transcription Benchmark on Apple Silicon.` |
| `phonon-2` | pocket-tts clone wav | 4.32s | **31.1 ms** | 30.0 / 34.4 ms | 34.5 ms | **139.0x RT** | `The quick brown fox jumps over the lazy dog with local zero shot cloning.` |

---

## Live CoreAudio Virtual-Cable Loopback Verification (`BlackHole 2ch`)

Verified end-to-end on real macOS CoreAudio hardware (`BlackHole 2ch`, zero external phone dialing) via `packages/voice/native/bluebox_mac_duplex.py`:

| Check | Audio Path | Measured Latency & Signal | Phonon-2 MLX Transcript |
| --- | --- | --- | --- |
| Single-turn playback + capture | `/tts/bytes` (`paradee-8m/af_heart`) → `bluebox_mac_duplex.py play` → `BlackHole 2ch` → simultaneous capture → `/stt/transcribe` | TTS **115.0 ms**, 4.60 s 48 kHz WAV, captured 5.46 s (`rms=0.0448`, `peak=0.4420`) | `Hello, this is a live hardware audio test on Apple Silicon.` (**100% verbatim**) |
| Two-turn full-duplex VAD loop | `bluebox_mac_duplex.py duplex` (`30 ms` RMS VAD + RX drain while speaking) | Turn 1 (`af_heart`): TTS **91.0 ms** → VAD 4.47 s; Turn 2 (`bf_isabella`): TTS **115.0 ms** → VAD 4.17 s → STT **88.1 ms** | Turn 1 & Turn 2 both transcribed **100% verbatim** with clean `{"type":"stop"}` exit (`rc=0`) |

---

## Tuning Notes

- **`Paradee-8M` (the first choice with `--local`):** ~8.5 MB ONNX model delivering **33–96 ms** median latency (**54x–94x real-time**) across English, French, and Spanish voices with word-level timestamps.
- **`Kokoro-82M` (high-fidelity local TTS):** Warmed on the persistent `tts_executor` thread across `en-us`, `en-gb`, `fr-fr`, and `es` with macOS P-core thread sizing (`hw.perflevel0.physicalcpu`) and ONNX Runtime spin-wait disabled (`allow_spinning=0`) for **709–944 ms** median (**5.0x–6.5x real-time**).
- **`Pocket-TTS` (local zero-shot voice cloning):** Lazy-loaded `mlx-community/pocket-tts` (`0 ms` boot impact) with `0o600` cached Mimi speaker embeddings (`speaker.safetensors`) delivering **413.0 ms** warm cloned synthesis (**10.5x real-time**) and strict `speakerConsent: true` enforcement.
- **`Phonon-2 MLX`, `Faster-Whisper`, and `FluidAudio Parakeet-v3` (local STT):** `Phonon-2 MLX` transcribes 4–5 s utterances in **31–47 ms** (**112x–139x real-time**), backed by `Faster-Whisper` (**319 ms**) and Apple Neural Engine CoreML `FluidAudio Parakeet-v3` (**276 ms**).
- **macOS LaunchAgent QoS tip:** Set `<key>ProcessType</key><string>Interactive</string>` in background `launchd` plists so macOS schedules the local voice daemon on Performance cores instead of clamping it to Background Efficiency cores.
