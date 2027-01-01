<div align="center">

# bluebox

**Your own voice and your own phone line, for any AI agent.**

Say who to call and what for, or let your AI app say it. Bluebox phones over your own iPhone and tells you what came out. The voice, the ears and the brain are hosted. Your Mac is only the bridge to your phone line.

<p>
  <a href="#formal-verification"><img src="https://img.shields.io/badge/Rules-Proved_in_Dafny-15803d?style=for-the-badge" alt="Rules proved in Dafny" /></a>
  <a href="https://vibestack.fun"><img src="https://img.shields.io/badge/Built_on-Vibestack-18181b?style=for-the-badge" alt="Built on Vibestack" /></a>
  <a href="https://vibelang.sh"><img src="https://img.shields.io/badge/Written_in-VibeLang-18181b?style=for-the-badge" alt="Written in VibeLang" /></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/Runtime-Node_26-18181b?style=for-the-badge" alt="Node 26" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-18181b?style=for-the-badge" alt="MIT License" /></a>
</p>

</div>

---

## Start

On a Mac or Linux, in a terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/NubsCarson/bluebox/main/scripts/install.sh | sh
~/.local/bin/bluebox serve
```

The first line takes a few minutes and downloads no models. It never asks for a password. On a Mac it needs Apple's command line tools (`xcode-select --install`), and it says so when they are missing. After an update, stop Bluebox and start it again.

Leave the second line running. In another terminal, enter your Bluebox key once and open the Control Panel:

```sh
~/.local/bin/bluebox key add
~/.local/bin/bluebox console
```

You make the key on your account page at [blueboxphone.com](https://blueboxphone.com/account), where you also copy your voice. **The hosted service is not open yet**, so today nobody can get a key. `key add` does not show what you paste, keeps it in a file that only you can read, and never prints it. Without a key Bluebox calls nobody and says where to get one.

Then tell your agent, on the same computer:

```text
Read http://127.0.0.1:4290/SKILL.md and follow it.
```

Bluebox starts in the safe setting: practice calls only, no real phone rings. A practice call:

```sh
~/.local/bin/bluebox call rehearse --objective "Ask when the shop opens" --caller-turn "Hello?"
```

Nobody is called. `--caller-turn` is what the other side says, and Bluebox answers as it would on the phone.

A real call from your own iPhone:

```sh
~/.local/bin/bluebox call live --to +14155550101 --objective "Ask when the shop opens" --for "Dave" --auto-ui
```

The other side hears at once: "Hi, I'm an AI, calling for Dave. When do you open?" You give the name once. When the call is over, Bluebox tells you in one sentence what came out.

## What Runs Where

| | On your computer | Hosted by us |
| --- | --- | --- |
| What it does | The sound in and out, dialing, hanging up, your safety settings, your saved numbers, the door for your agents | The voice (a ready one, or your own, copied with your consent), the ears and the brain |
| Costs | Nothing. MIT licensed | Your first call is free. Then from $9 a month (planned), only for what was spoken, heard and thought |
| Account | None | An email address and a key |

**Real calls need a Mac, and somebody who starts them.** That is you, or an AI app that you connected once. Nothing else is asked: no list of allowed numbers, no yes for each call. Bluebox still never calls emergency numbers, numbers that cost extra, or somebody who said never to call again. Stop ends everything at once, and the next call works again right away. If you want to be asked before each call, switch it on: `bluebox policy ask on` ([what connected apps can and cannot do](#who-can-start-a-call)). After 30 minutes Bluebox ends a real call by itself: it says goodbye and hangs up.

**A call never goes silent.** Before a call goes out, Bluebox has its first words and its goodbyes ready as sound, and has checked that the voice, the ears and the brain answer. If not, nobody is called. When your money runs out in a call, it says goodbye and hangs up.

## What It Does

1. **Any agent:** Works with **Antigravity, Claude Code, Codex, Grok Bot, ChatGPT, Claude, Cursor, OpenClaw, Hermes, ElizaOS v4, Homou CRM, AutoGTM**, or any MCP, Cartesia SDK, or OpenAI Audio client via **`SKILL.md`**, **`stdio` MCP**, **OAuth 2.1 PKCE Streamable HTTP `/mcp`**, or **`@elizaos/plugin-bluebox`**.
2. **Your own voice:** `127.0.0.1:4290` answers Cartesia- and OpenAI-compatible requests for speaking and listening and passes them to the hosted service with your key, so your programs need no key of their own.
3. **A phone that your AI app can use:** Calls over your iPhone and Mac (`MacContinuity` with `BlueboxHelper.app`) or your own phone company account (`Carrier`), and **`Rehearsal`** calls that dial nobody. A connected AI app can find a place (`place_find`), start a call with who and what (`call_start`), follow it (`call_status`) and hang up (`call_hangup`). You keep the stop button, the switch for being asked first, and the list of people who said never to call again. Bluebox does not record calls; it keeps the written turns.

---

## Connect an Agent

While `bluebox serve` is running, this button opens Cursor on your computer with the line from [Start](#start) already typed. [`skills/bluebox/SKILL.md`](skills/bluebox/SKILL.md) is what it reads:

<p>
  <a href="https://cursor.com/link/prompt?text=Read%20http%3A%2F%2F127.0.0.1%3A4290%2FSKILL.md%20and%20follow%20it."><img src="https://img.shields.io/badge/Launch-Cursor-1D4ED8?style=for-the-badge" alt="Launch in Cursor" /></a>
</p>

An agent on a website, such as ChatGPT or Claude in the browser, runs on another computer and cannot read `127.0.0.1` on yours. It needs a public address for your Bluebox (`serve --issuer <url>`), and you pair it there.

> Open **`http://127.0.0.1:4290/`** for the agent-first landing page (buttons that open **Antigravity, Codex, Claude Code, Grok Bot, Claude, Cursor, OpenClaw and Hermes** on this computer and the ChatGPT website) and run **`pnpm bluebox console`** for the local **Control Panel** (when a call goes out, the call that runs, connected apps, setup, and Stop).

---

## Run It Yourself

Three ways. The one line from [Start](#start) runs [`scripts/install.sh`](scripts/install.sh). It puts Bluebox into `~/.local/share/bluebox`, brings its own Node 26 when yours is older, and sets up the sound bridge to your phone line. Run it again to update, then stop Bluebox and start it again. `BLUEBOX_BRIDGE=no` leaves the bridge out, for a computer that makes no calls.

### In a container

```sh
git clone https://github.com/NubsCarson/bluebox
cd bluebox
docker compose up -d
docker compose exec bluebox bluebox key add
```

The port is open to your own computer only ([`compose.yaml`](compose.yaml)). Leave the `127.0.0.1` in front of it. `docker compose exec bluebox bluebox console` prints the link to the Control Panel. The container cannot make real calls over your iPhone, use your microphone or loudspeaker, or look up Mac contacts.

### From the source

You need **Node 26+**, **pnpm 10+** and, for the sound bridge, [uv](https://docs.astral.sh/uv/).

```sh
git clone https://github.com/NubsCarson/bluebox
cd bluebox
pnpm install
pnpm build
bash packages/voice/native/setup-voice-env.sh
pnpm bluebox key add
pnpm bluebox serve
```

`setup-voice-env.sh` puts the sound bridge into `~/.bluebox`: two small Python packages for sound and, on a Mac, three small helper programs. It downloads no models. Only calls from this computer and `bluebox talk` need it.

### Engines of your own, for developers

The earlier engines for this computer are still in the source. They are not part of a normal install, nothing starts them by itself, and Bluebox never falls back to them. You name them each time:

```sh
bash packages/voice/native/setup-voice-env.sh --local     # about 4 GB
pnpm bluebox serve --local --spawn-voice
pnpm bluebox brain start --local
pnpm bluebox call live --local --to +14155550101
```

`--local` also takes your own language model (`--llm-url`, or `BLUEBOX_LLM_URL` in `.env`). Every engine and its speed is in [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

### Then

Run **`pnpm bluebox console`** to open the Control Panel with your safety settings and calls. The command hands your browser a key that is saved in `~/.bluebox/console-key` (only your user can read it). Without that key, and from any other computer, the Control Panel stays locked. Bluebox starts in the safe setting: practice calls only, no real phone rings.

Settings such as a carrier login go into a `.env` file in the folder of Bluebox (`~/.local/share/bluebox/current` after the one-line install, and an update keeps it). Copy [`.env.example`](.env.example) and fill in what you need.

In this README `pnpm bluebox` means the copy from the source. With the one-line install, write `~/.local/bin/bluebox` instead, and in the container `docker compose exec bluebox bluebox`.

### If You Already Use Bluebox

Your data and your paired agents carry over. These things changed for scripts:

- Voice, ears and brain are hosted now and need your key: `bluebox key add`. The engines on your own computer work only with `--local`, so `serve --spawn-voice` is now `serve --local --spawn-voice`.
- The Control Panel API (`/api/console/...`) answers only with the header `X-Bluebox-Console` and the content of `~/.bluebox/console-key`. Without it the answer is 401.
- There is no safety setting, no list of allowed numbers and no lock after a stop any more. Your saved numbers stay as an address book: `bluebox numbers` instead of `bluebox allowlist`. A call goes out when you or a connected AI app starts it. To be asked before each call, run `bluebox policy ask on`. Only a person can switch that off again.
- `policy posture`, `policy kill`, `policy resume` and `init --posture` are gone. `bluebox policy stop` ends everything that runs.
- `pair approve` waits for a person's yes in the Mac's Touch ID or password window.
- `call ... --record` is gone. Calls are not recorded.
- The MCP field `recordRequested` is gone too.

If you make calls from your Mac, your `BlueboxHelper` may be too old to close the Call banner when you press stop. `bluebox setup` says so and shows the command that builds it again (`setup-voice-env.sh --rebuild-helper`). After that, switch BlueboxHelper on under Accessibility. The first call also asks whether Bluebox may record audio from other apps: that is how it hears the call. Until then Bluebox starts no call from the Mac.

---

## In-Chat Voice Mode (Control Any Agent by Voice)

Control **any AI agent directly inside its own chat session** (**Antigravity, Claude Code, Codex, Cursor, OpenClaw, Hermes**, or any shell-capable agent) by voice while your agent keeps its tools, memory, and workspace context:

```sh
pnpm --silent bluebox talk --once --say "Voice mode is on. What would you like me to do?" --listen --json
```

**How the In-Chat Voice Loop works:**
1. Ask your agent in chat to **use voice mode** (once [`SKILL.md`](skills/bluebox/SKILL.md) is installed via `bluebox setup --install-skill`, it knows the loop automatically).
2. Your agent runs `bluebox talk --once --say "<short spoken reply>" --listen --json`. Bluebox speaks with your newest hosted voice (or `--voice <id>`), listens until you pause (`--wait-timeout 25 --silence-ms 1750`, soft chimes unless `--no-chime`), has it written down by the hosted ears, and returns pure JSON (`data.heard`, `data.timedOut`, `data.ttsLatencyMs`, `data.sttLatencyMs`, `data.vad`).
3. Your agent acts on `data.heard` using all of its native tools, then speaks the short result back via `--say` and keeps listening.
4. Say **"stop"** or **"exit voice mode"** at any time — the agent confirms (`bluebox talk --once --say "Exiting voice mode." --json` without `--listen`) and exits voice mode immediately.

**Hands-free in a terminal:** with your own CLI as the brain, or without `--cmd` with the hosted brain:

```sh
pnpm bluebox talk --cmd "claude -p"
pnpm bluebox talk
```

See what it would use, without opening the microphone, with `--dry-run --json`.

---

## Speed

What counts in a call is the time from the last word of the other person to the first sound of the answer. Bluebox streams the answer of the brain, starts to speak after its first sentence, plays sound while the rest is still being made, and keeps its connections open. `bluebox call live` prints that time for every answer (`First sound ... ms after their last word`).

---

## Architecture

```mermaid
flowchart LR
  subgraph Agents["Any Agent"]
    A1["Local MCP (stdio): Antigravity, Claude Code, Codex, Grok Bot, Cursor, OpenClaw, Hermes, Homou CRM, AutoGTM"]
    A2["Remote MCP (OAuth 2.1 PKCE HTTP): ChatGPT, Claude, Mobile Agents"]
    A3["ElizaOS v4 (@elizaos/plugin-bluebox): Local ASR/TTS + Actions"]
    A4["Cartesia & OpenAI SDK Drop-In Clients"]
  end

  subgraph Daemon["Bluebox Unified Daemon (127.0.0.1:4290 · Node 26 · VibeLang)"]
    CORE["@bluebox/core\nRules proved in Dafny\nVoice · Policy · Call · Pairing"]
    MCP["@bluebox/mcp\n14 Ajv Tools · OAuth 2.1 PKCE\nRead-Only Contacts · SHA-256 Tokens"]
    PHONE["@bluebox/phone\nSQLite WAL · CallBrain · Chat-Relay\nCarrier SIP/Streams · Mac Continuity"]
    UI["apps/console\nYour calls, Control Panel & Setup"]
  end

  subgraph Hosted["Hosted by Bluebox (your key)"]
    TTS["Your own copied voice"]
    STT["Ears"]
    LLM["Brain"]
  end

  CA["Bridge to your phone line (macOS CoreAudio): BlackHole 2ch · bluebox-audio-tap · bluebox-audio-route · bluebox_mac_duplex --bridge"]

  A1 <--> MCP
  A2 <--> MCP
  A3 <--> MCP
  A4 <--> Daemon
  MCP <--> CORE
  PHONE <--> CORE
  UI <--> CORE
  PHONE <--> Hosted
  PHONE <--> CA
```

---

## Cartesia & OpenAI API Drop-In

While `bluebox serve` runs, programs on this computer can use your voice at `http://127.0.0.1:4290` in the shape of Cartesia or OpenAI. Bluebox adds your key and passes the request to the hosted service, so it costs money like everything you say.

```sh
curl -s http://127.0.0.1:4290/tts/bytes \
  -H "Content-Type: application/json" \
  -H "Cartesia-Version: 2026-08-14" \
  -d '{
    "transcript": "I never said this out loud.",
    "voice": { "mode": "id", "id": "af_heart" },
    "output_format": { "container": "wav", "encoding": "pcm_s16le", "sample_rate": 24000 }
  }' \
  --output sample.wav

curl -s http://127.0.0.1:4290/v1/audio/speech \
  -H "Content-Type: application/json" \
  -d '{"voice":"alloy","input":"The same in the shape of OpenAI."}' \
  --output sample.wav
```

`GET /voices` lists your voices. A standard name such as `af_heart` or `alloy` means your newest voice. Listening is `POST /stt/transcribe` or `POST /v1/audio/transcriptions`. The WebSocket addresses exist only with `--local`.

---

## ElizaOS v4 Plugin (`@elizaos/plugin-bluebox`)

`@elizaos/plugin-bluebox` implements the structural **ElizaOS v4 (`@elizaos/core >= 4.0.0-alpha.0`)** plugin contract. It is not published on npm yet: clone this repository, run `pnpm build`, and add `packages/eliza-bridge` to your workspace. Then:

```ts
import { createBlueboxElizaPlugin } from "@elizaos/plugin-bluebox";

export const agentPlugins = [
  createBlueboxElizaPlugin({
    baseUrl: process.env.BLUEBOX_BASE_URL ?? "http://127.0.0.1:4290",
    defaultVoiceId: "af_heart",
  }),
];
```

- **Automatic Local ASR/TTS Discovery:** Registers `TEXT_TO_SPEECH` and `TRANSCRIPTION` at priority `-50` (beating `plugin-localinference`'s `-100` while yielding to cloud API keys at `0+`) with `modelMetadata: { local: true }`, matching ElizaOS v4 `agent-host` discovery. Speech comes back as one clip.
- **Services:** `BlueboxService` (`serviceType = "bluebox"`) and `BlueboxTranscriptionService` (`serviceType = "transcription"`, implementing `ITranscriptionService`).
- **Actions & Provider:** `BLUEBOX_SPEAK`, `BLUEBOX_LIST_VOICES`, `BLUEBOX_PREPARE_CALL`, `BLUEBOX_CALL_STATUS`, and `BLUEBOX_STATUS`.
- **ElizaOS on a call:** `bluebox call live --local` finds an ElizaOS on this computer by itself (`ELIZA_API_URL`, default `http://127.0.0.1:3000`). `createElizaCallBrain` wraps an `AgentRuntime` for your own code, with secret scrubbing and a 400-character limit; it fails with a clear error instead of speaking a stock line, and Bluebox's own calls do not use it.

---

## Read-Only Contacts Lookup, Carrier SIP/Streams & Mac Phone Continuity

### Read-Only macOS Contacts Search (`contacts_search` / `bluebox contacts search`)

Any agent can look up a contact by name, nickname, organization, or note on macOS and nobody is called by it:

```sh
pnpm bluebox contacts search "Harbor Dental" --limit 5 --json
```

- Invokes macOS `Contacts.app` via JXA (`osascript -l JavaScript`) passing the query safely through `argv` and normalizes matched numbers via `@bluebox/core`'s `normalizePhoneNumber` to E.164 (`{ label, raw, e164 }`).
- **Strictly read-only:** it changes nothing and calls nobody. When several people match, the agent asks which one you mean.
- Degrades gracefully on non-macOS hosts or when macOS Contacts permission is denied (`supported: false` + clear remediation hint).

### Carrier SIP & Media Streams (`--mode Carrier`)

For calls through a phone carrier, without any macOS permission:

```sh
BLUEBOX_SIP_HOST=sip.telnyx.com BLUEBOX_SIP_USER=... BLUEBOX_SIP_PASSWORD=... \
  pnpm bluebox call live --mode Carrier --to +14155550101
```

- **Direct pure-Node SIP/RTP:** RFC 3261 Digest auth + UDP G.711 μ-law RTP directly into Bluebox and the hosted voice, ears and brain (made for Telnyx SIP, Twilio Elastic SIP, VoIP.ms, SignalWire, BulkVS, LiveKit SIP and Asterisk, no tunnel needed). It is tested against a local SIP peer and has not been tried with a real carrier yet.
- **Your agent on the line:** keep `bluebox serve` running and let your agent wait in `call_relay_poll`. It then hears the caller and its replies are spoken, over `stdio` MCP as well as `/mcp`. Without a waiting agent the hosted brain answers.
- **AI disclosure:** on every real call Bluebox itself says first that it is an AI and for whom it calls. No setting switches that off, and "Require AI voice disclosure" counts for practice calls only. Asked later whether it is a robot, it says yes. A sentence of the brain that says otherwise, or that asks whether recording is okay, is never spoken.
- **Bidirectional Media Streams:** need a public address (`serve --issuer`) and one of `TWILIO_AUTH_TOKEN`, `TELNYX_PUBLIC_KEY` or `BLUEBOX_TELEPHONY_SECRET`, so that nobody else can start one. To hang up, Bluebox also needs `TELNYX_API_KEY` for Telnyx and `TWILIO_AUTH_TOKEN` for Twilio. Without the right one it may only be able to switch the voice off, and then it says `STILL ON THE LINE`. `POST /api/telephony/twiml`, `POST /api/telephony/texml`, and `WS /api/telephony/stream` connect Twilio and Telnyx Media Streams directly to Bluebox, which speaks, hears and thinks with the hosted service or lets your connected agent answer.

### Mac Phone Continuity, CoreAudio Duplex & `BlueboxHelper.app`

For real outbound calls on macOS via iPhone Continuity (no extra carrier fees):

1. Install **BlackHole 2ch** separately (`brew install blackhole-2ch` — optional external GPL-3.0 virtual audio driver, never bundled or vendored by Bluebox) and enable **Calls on Other Devices** in iPhone Settings → Phone.
2. Compile the included Swift helpers (`bluebox-audio-tap`, `bluebox-audio-route`, and `~/.bluebox/BlueboxHelper.app`) and install `sounddevice` for `packages/voice/native/bluebox_mac_duplex.py` (handled automatically by `setup-voice-env.sh` and verified by `bluebox setup` / `bluebox doctor`).
3. Rehearse, prepare, or place a live call:
   ```sh
   pnpm bluebox call rehearse --to +14155550101 --objective "Confirm business hours" --json
   pnpm bluebox call prepare --to +14155550101 --objective "Confirm appointment" --mode MacContinuity --json
   pnpm bluebox call live --mode MacContinuity --to +14155550101 --auto-ui
   ```
4. **Native macOS Continuity Dialogs (`BlueboxHelper.app` or Open-Source Computer Use):** When `open tel:<e164>` triggers macOS Phone Continuity's native OS banner (`Click to Call`) or FaceTime/Phone `End` button:
   - Use Bluebox's built-in MIT **`BlueboxHelper.app`** (`bluebox-phone-ui`, strictly scoped to NotificationCenter/Phone/FaceTime; toggle once in `bluebox setup --open accessibility` or `/console → Setup → Enable…`) via `--auto-ui`. Bluebox also uses it to press `End`, so without it no call from the Mac is started. For the `Click to Call` banner you can also use your agent's built-in Computer Use / [`trycua/cua`](https://github.com/trycua/cua) / [`steipete/Peekaboo`](https://github.com/steipete/Peekaboo) / [`amontlabs/lcu`](https://github.com/amontlabs/lcu).
   - Only for a call that Bluebox started. Never use it to press Connect or to switch "Ask me before each call" off.
5. Bluebox acquires an atomic `0o600` CoreAudio route lease (`~/.bluebox/state/audio-route-lease.json`) with stale-PID recovery and a formal `needsHangup` safety guard so your real microphone is never restored prematurely mid-call.

---

## Who Can Start a Call

- **You, or an AI app that you connected.** An app is connected with one click in Bluebox, and only a person can click. From then on it can call people for you without asking again, until you take it back. What it does is shown in Bluebox, with its name.
- **Nobody else over the local address.** A web page on the internet, a link, and a program that was never connected get no call out of it: it answers only on this computer, to the page with its key, or to a connected app with a token of its own.
- **Never:** emergency numbers, numbers that cost extra, and people who said in a call that they never want to be called again. Only you can take somebody off that list.
- **If you want to be asked:** `bluebox policy ask on`, or the switch in the Control Panel. Then the Mac's own Touch ID or password window shows the number and the whole task before each call, and only a person can switch it off again.
- **What this cannot do:** It is not a wall against other programs on your computer. Any program that runs as you, for example a script written by an agent with a terminal, can use Bluebox's commands, change its files, or use your phone app directly. Give a terminal only to agents you trust with your phone.
- **Stop really hangs up:** The stop button, `bluebox policy stop` and `bluebox call kill-all` cut the voice, hang up and end everything that was planned, on SIP, Twilio streams (with `TWILIO_AUTH_TOKEN`), Telnyx streams (with `TELNYX_API_KEY`) and Mac calls. The next call works at once, there is nothing to unlock. A Mac call counts as over only when Bluebox saw its End button and the button is gone, or when it closed a Call banner that nobody pressed. If it cannot tell, or a hang-up fails, Bluebox says `STILL ON THE LINE`, keeps your microphone away from the call and tries again, until you say that the call is over. A call that may still be on the line, because the hang-up was never confirmed or its program was killed, stays listed as `MAY STILL BE ON THE LINE` until you check it and clear it with `bluebox call hangup <id> --confirm`. An agent cannot clear it for you. A call also ends by itself after 30 minutes, whichever way it was placed: Bluebox says why, hangs up, and only then counts it as over in the same way. Only one Mac call runs at a time for your Mac user, and your real microphone comes back only after the line is closed (`needsHangup` guard). If that microphone is gone by then, the Mac gets its built-in one, never the virtual one.
- **Explicit Consent for Voice Cloning:** `voice_clone` requires `speakerConsent: true`. Calls are not recorded. The proved rules already say that a recording would need a request and a given consent.
- **No Self-Approval, No Leaked Secrets:** Pairing and OAuth 2.1 PKCE consent show a code that a person approves in the Control Panel or with `pnpm bluebox pair approve <code>`, which opens the same Touch ID or password window with the agent's name and everything it may do. The Control Panel shows the same list. An agent from outside can never delete a voice; the consent page cannot approve itself, and it opens only on this computer. Bluebox stores only SHA-256 token hashes (`0o600`), and keeps sealed provider keys out of snapshots, transcripts, and tool outputs (`scrubSecrets`).

---

## Connecting Bluebox (`:4290` / MCP) to Homou CRM & AutoGTM Skills

Bluebox has one address on this computer plus local `stdio` MCP, so external CRMs and agent skill packs can add your voice and your calls:

| Surface | Default Endpoint / Command | Role |
| --- | --- | --- |
| **Unified Daemon** | `http://127.0.0.1:4290` (`bluebox serve`) | Health (`/health`), Cartesia/OpenAI voice API (`/tts/bytes`, `/stt/transcribe`, `/v1/audio/*`, WS `/tts/websocket`, `/stt/websocket`), Live Console API (`/api/console/{snapshot,action,setup,setup/open}`), Chat-Relay (`/api/relay/{caller,next,reply}`), Telephony Media Streams (`/api/telephony/{twiml,texml,stream}`), OAuth 2.1 PKCE HTTP MCP (`/mcp`), and `/SKILL.md`. |
| **Local `stdio` MCP** | `bluebox mcp --settings` prints the settings to paste | 16 Ajv-validated tools (`additionalProperties: false`) for local MCP runtimes. |

### Homou CRM Integration
- Point Homou's local Bluebox calling provider at `BLUEBOX_BASE_URL=http://127.0.0.1:4290` (verified via `GET /health`).
- **Calls:** Homou starts and follows calls and reads their state (`call_start`, `call_status`, `call_hangup`, `policy_status`, `numbers_list` via MCP or `/api/console/snapshot` + `POST /api/console/action` for actions the person takes in Homou on the same computer; both need the header `X-Bluebox-Console` with the content of `~/.bluebox/console-key`). Bluebox decides whether a call goes out, and holds the sound of the Mac.
- **Local transcripts & voice:** Homou can sync completed Bluebox call turns into its call log, and optionally point transcription at `POST /stt/transcribe` (or OpenAI-compatible `POST /v1/audio/transcriptions`) and voice synthesis at `POST /tts/bytes` (or `POST /v1/audio/speech`).

### AutoGTM & Agent Skills Integration
- Serve Bluebox locally (`pnpm bluebox serve --host 127.0.0.1 --port 4290`) and install the Bluebox skill across agent skill roots with `pnpm --silent bluebox setup --install-skill`, or hand any agent `Read http://127.0.0.1:4290/SKILL.md and follow it.`
- Register Bluebox's `stdio` MCP server (or pair over OAuth 2.1 PKCE `POST /mcp`) alongside AutoGTM / Homou MCP so agents can look up contacts read-only (`contacts_search`), rehearse without dialing (`call_rehearse`), call people (`call_start`), and answer in live calls with `call_relay_poll` / `call_relay_reply`.

---

## Formal Verification

The rules about safety, consent, money and links are written in `spec/` and proved in Dafny by `pnpm check`. On this version that is **1,236 proofs**, none left out and none taken on trust. They cover the rules, not the audio, phone or Python code around them.

| Rules | Proofs | What is proved |
| --- | ---: | --- |
| [`spec/voice/index.md`](spec/voice/index.md) | 36 | A copied voice needs the speaker's consent. A voice in use cannot be deleted. Without a key nothing speaks, and no engine on your computer steps in unasked |
| [`spec/policy/index.md`](spec/policy/index.md) | 75 | A call goes out when the person or a connected AI app started it, the number is a real one and not an emergency number or one that costs extra, nobody there said never to call again, and stop was not pressed for it. Nothing else is asked, unless the person switched that on. Every dial attempt is logged |
| [`spec/call/index.md`](spec/call/index.md) | 90 | One call at a time holds the Mac's sound. A recording is kept only when it was asked for and agreed to. Every real call has the same longest length. Nobody on the line is left in silence |
| [`spec/pairing/index.md`](spec/pairing/index.md) | 42 | An agent can never connect itself. A pairing works once, and a removed token stays removed |
| [`spec/core/index.md`](spec/core/index.md) | 10 | The four above agree with each other |
| [`spec/core/plans.md`](spec/core/plans.md) | 15 | Each price is above what it costs. Nothing is sold while it is switched off |
| [`spec/core/link.md`](spec/core/link.md) | 87 | Dialing, copying a voice and reading contacts never pass a link, and an agent on it never sees your own calls |
| [`spec/cloud/money.md`](spec/cloud/money.md) | 129 | Nobody spends more than they paid. Each payment counts once |
| [`spec/cloud/free.md`](spec/cloud/free.md) | 39 | One free call for each person and each Mac, at most three minutes, and never more than the money set aside for it |
| [`spec/cloud/voices.md`](spec/cloud/voices.md) | 124 | Nobody speaks with somebody else's voice. A removed voice stays removed |
| [`spec/cloud/brain.md`](spec/cloud/brain.md) | 15 | An answer never costs more than was set aside. Words that were sent are paid, and an answer without a word costs nothing |
| [`spec/cloud/desk.md`](spec/cloud/desk.md) | 51 | One switch stops all paid work |
| [`spec/cloud/access.md`](spec/cloud/access.md) | 81 | A sign-in code works once. A removed key never works again |
| [`spec/console/index.md`](spec/console/index.md) | 12 | A copy on your own computer sells nothing |
| [`spec/console/calls.md`](spec/console/calls.md) | 28 | A call that may be on the line can always be ended |

---

## Verified CLI & MCP Reference

Every CLI command supports `--json` and `--help`:

```sh
bluebox init [--data-dir <dir>] [--json]
bluebox key <add|status|remove> [--data-dir ~/.bluebox] [--json]
bluebox serve [--host 127.0.0.1] [--port 4290] [--data-dir ~/.bluebox] [--issuer <url>] [--console-dir <dir>] [--smoke] [--json]
bluebox console [--port 4290] [--data-dir ~/.bluebox] [--json]
bluebox setup [--open accessibility|contacts|microphone|audio|reveal-helper] [--install-skill] [--data-dir ~/.bluebox] [--json]
bluebox talk [--once] [--say <text>] [--listen] [--wait-timeout <sec>] [--silence-ms <ms>] [--no-chime] [--cmd "claude -p"|"codex exec"] [--voice <id>] [--dry-run] [--json]
bluebox brain status [--json]
bluebox voice <list|health|speak|transcribe> [--json]
bluebox call <rehearse|prepare|dial|live|status|hangup|kill-all> [--mode Rehearsal|Carrier|MacContinuity] [--json]
bluebox contacts search <query> [--limit <n>] [--json]
bluebox numbers <list|add|remove|allow-again> [<number>] [--json]
bluebox policy <status|ask|stop> [on|off] [--json]
bluebox pair <start|approve|tokens|revoke> [--json]
bluebox mcp [--stdio|--describe|--settings] [--data-dir ~/.bluebox] [--json]
bluebox connect <code|status|off> [--allow calls,relay,safety] [--json]
bluebox billing plans [--json]
bluebox doctor [--data-dir ~/.bluebox] [--json]
```

`serve`, `call`, `talk`, `voice`, `brain`, `mcp`, `setup` and `doctor` also take `--local`, for [engines of your own](#engines-of-your-own-for-developers).

**MCP settings for any agent on this computer:** this prints them with the right paths, ready to paste. It works after each way of installing.

```sh
~/.local/bin/bluebox mcp --settings                  # after the one-line install
pnpm --silent bluebox mcp --settings                 # from the source
docker compose exec bluebox bluebox mcp --settings   # in the container
```

After the one-line install they look like this:

```json
{
  "mcpServers": {
    "bluebox": {
      "command": "<your home folder>/.local/bin/bluebox",
      "args": ["mcp", "--stdio"]
    }
  }
}
```

Write whole paths. An agent does not start in the folder of Bluebox and does not know `~`. Never use bare `pnpm bluebox mcp --stdio`: pnpm prints two lines of its own first, and strict clients stop there.

**16 Strictly Validated MCP Tools (`additionalProperties: false`):**
`voice_list` · `voice_speak` · `voice_transcribe` · `voice_clone` · `place_find` · `call_start` · `call_rehearse` · `call_prepare` · `call_dial` · `call_status` · `call_hangup` · `call_relay_poll` · `call_relay_reply` · `policy_status` · `numbers_list` · `contacts_search`

---

## Workspace Layout & Local Verification

| Path | Package | Role |
| --- | --- | --- |
| `spec/` | Rules | Written in Quint and proved in Dafny: voice, policy, call, pairing, core, console and the hosted service |
| `packages/core` | `@bluebox/core` | Generated Effect 4 / VibeLang state machines & shared pure functions |
| `packages/voice` | `@bluebox/voice` | The sound bridge (Swift CoreAudio helpers, `bluebox_mac_duplex.py`, `bluebox_bridge.py`), the Cartesia/OpenAI HTTP+WS router and, for `--local`, the voice worker for this computer |
| `packages/phone` | `@bluebox/phone` | Node 26 `node:sqlite` WAL store, encrypted secrets, CallBrain + Chat-Relay, Rehearsal / Carrier / Mac Continuity transports |
| `packages/mcp` | `@bluebox/mcp` | Dual-transport (`stdio` + OAuth 2.1 PKCE HTTP) MCP server with 16 Ajv-validated tools (including read-only `contacts_search`) wired to `Pairing.Machine` |
| `packages/eliza-bridge` | `@elizaos/plugin-bluebox` | Standalone ElizaOS v4 local ASR/TTS plugin, `ITranscriptionService`, actions, provider, and `CallBrain` |
| `packages/cli` | `@bluebox/cli` | `bluebox` CLI (`--json`), `setup`, `talk`, `brain`, `contacts`, `doctor`, direct SIP/RTP & Media Streams, live Console API, and unified `bluebox serve` daemon (`127.0.0.1:4290`) |
| `apps/console` | `@bluebox/console` | The pages: the site (`/`), prices, the guide, accounts for the hosted service, and the local console (`/console`) |
| `apps/cloud` | `@bluebox/cloud` | The hosted service: voice, ears, brain, accounts and money. Off unless its owner switches it on |
| `Dockerfile`, `compose.yaml`, `scripts/install.sh` | Run it yourself | The container and the one-line install |
| `skills/bluebox/SKILL.md` | Agent Skill | Onboarding skill for any agent, served at `/SKILL.md` and `/.well-known/agent-skills/bluebox/SKILL.md` |
| `docs/BENCHMARKS.md` | Speed Evidence | Verified `python3 packages/voice/native/bench_voice.py --markdown` per-model & per-voice latency tables + `BlackHole 2ch` hardware loopback proof |
| `docs/HOSTING_AND_TIERS.md` | Hosting | What is free, what hosting sells, how it is built and how the site is published |
| `.env.example` | Settings | Every setting with an empty value |
| `scripts/cloud.mjs` | The hosted service online | `plan`, `publish`, `visit`, `check`, `stop`, `back`, `restore` and more. Without a word behind it, it lists them. Asks before it changes something, except for `stop` |
| `scripts/deploy-cloud.mjs` | Used by the one above | Shows what publishing the hosted service would make and cost. Sends nothing without `--publish` and a typed yes |
| `scripts/setup-stripe.mjs` | Shop | Makes the products, prices and webhook of the hosted service in Stripe, without showing the key |
| `scripts/verify-console-dist.mjs` | Site check | `pnpm console:check` looks for missing files and for private data in the built pages |

## Hosting

The hosted service is in [`apps/cloud`](apps/cloud): the voice, the ears and the brain. Your first call is free. Then from $9 a month (planned). **It is not open, and nothing is for sale.** It makes no phone calls itself: a call goes out over your own phone line, from your own computer.

You can try all of it on your own computer, with a pretend Stripe and pretend email. Nothing leaves your computer:

```sh
pnpm build
pnpm --filter @bluebox/cloud run try
```

Prices, limits and how it works are in [`docs/HOSTING_AND_TIERS.md`](docs/HOSTING_AND_TIERS.md). `pnpm bluebox billing plans` prints the prices without going online.

To check your copy of the source:

```sh
pnpm build
pnpm console:check
pnpm quick
pnpm lint
pnpm check
python3 packages/voice/native/bench_voice.py --markdown
```

The tests of the Python voice worker and voice scripts need a Python with the worker's packages, for example `BLUEBOX_VOICE_PYTHON=~/.bluebox/venv/bin/python`. Without one they are skipped, except in CI, where that counts as a failure.

## License, External Dependencies & Model Attribution

Bluebox source code is MIT licensed — see [LICENSE](LICENSE).

The built pages contain other people's code and fonts. `pnpm build` writes all their notices into `apps/console/dist/licenses.txt`, and the site serves them at `/licenses.txt`. The files in [`patches/`](patches) change three MIT-licensed packages (VibeLang, its Vite plugin and Vibestack), and [`.agents/skills`](.agents/skills) comes with Vibestack ([notice](.agents/skills/LICENSE.pstack)).

### Optional External System Tools (Not Bundled)
- **[BlackHole 2ch](https://github.com/ExistentialAudio/BlackHole) (GPL-3.0):** Optional macOS virtual CoreAudio loopback driver used only for `MacContinuity` calling. BlackHole is **never vendored or redistributed** by Bluebox; users who want Mac Phone Continuity install it separately (for example via `brew install blackhole-2ch`).

### External Local Model Weights (Downloaded On Demand / User-Cached)
Bluebox does not bundle model weights in this repository, and a normal install downloads none. Only `packages/voice/native/setup-voice-env.sh --local` and starting engines with `--local` download or read cached third-party models under their respective upstream licenses:

| Engine / Role | Upstream Model / Repo | License |
| --- | --- | --- |
| `paradee-8m` (default streaming TTS) | [`sahilmahendrakar/paradee`](https://github.com/sahilmahendrakar/paradee) | Apache-2.0 |
| `kokoro-82m` (high-fidelity local TTS) | [`hexgrad/Kokoro-82M`](https://huggingface.co/hexgrad/Kokoro-82M) (`kokoro-onnx`) | Apache-2.0 |
| `pocket-tts` (optional zero-shot voice cloning) | [`mlx-community/pocket-tts`](https://huggingface.co/mlx-community/pocket-tts) (from [`kyutai/pocket-tts`](https://huggingface.co/kyutai/pocket-tts)) | CC-BY-4.0 (attribution required) |
| `phonon-2` (Apple Silicon MLX STT) | [`FermionResearch/Phonon-2`](https://huggingface.co/FermionResearch/Phonon-2) (`fermion-research`) | CC-BY-4.0 (attribution required) |
| `faster-whisper` (CPU int8 STT) | [`Systran/faster-whisper-tiny.en`](https://huggingface.co/Systran/faster-whisper-tiny.en) | MIT |
| `parakeet-v3` (Apple Neural Engine CoreML STT) | [`FluidInference/parakeet-tdt-0.6b-v3-coreml`](https://huggingface.co/FluidInference/parakeet-tdt-0.6b-v3-coreml) (NVIDIA Parakeet TDT 0.6B v3) | CC-BY-4.0 (attribution required) |
| Local standalone LLM brain default (`bluebox brain start`) | [`mlx-community/Llama-3.2-3B-Instruct-4bit`](https://huggingface.co/mlx-community/Llama-3.2-3B-Instruct-4bit) (overridable via `--model`) | Llama 3.2 Community License |
