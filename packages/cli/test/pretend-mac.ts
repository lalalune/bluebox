// spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely"; spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

interface Starting {
  readonly file: string;
}

const [folder = "", ...words] = process.argv.slice(2);
if (!path.isAbsolute(folder)) throw new Error("Use it like this: node pretend-mac.ts /an/empty/folder serve --port 5756");

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const bin = path.join(folder, "bin");
const dataDir = path.join(folder, "bluebox");
const NOTHING_LIKE_THAT = path.join(bin, "not-on-the-pretend-mac");
const OWNER = "Ann Example";

function findPython(): string {
  const found = process.env.PRETEND_BRIDGE === "js" ? "" : spawnSync("python3", ["-c", "import numpy, sys; print(sys.executable)"], { encoding: "utf8" }).stdout;
  return found.trim() || path.join(bin, "python");
}

function write(file: string, lines: readonly string[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, ["#!/bin/sh", `M='${folder}'`, 'log() { echo "$*" >> "$M/events"; }', ...lines, ""].join("\n"), { mode: 0o755 });
}

function run(program: string): string {
  return `exec '${process.execPath}' '${path.join(import.meta.dirname, program)}' "$M" "$@"`;
}

function furnish(helperVersion: number): void {
  const device = (name: string, uid: string, hasInput: boolean, hasOutput: boolean) => ({ name, uid, hasInput, hasOutput });
  const devices = [
    device("Desk Mic", "BuiltInMicrophoneDevice", true, false),
    device("BlackHole 2ch", "BlackHole2ch_UID", true, true),
    device("Speakers", "BuiltInSpeakerDevice", false, true),
  ];
  write(path.join(bin, "open"), [
    'case "$1" in tel:*) ;; *) log "opened $1"; exit 0;; esac',
    'if [ -e "$M/no-iphone" ]; then exit 1; fi',
    'log "dialed ${1#tel:}"; : > "$M/call-window"',
  ]);
  write(path.join(bin, "id"), [`echo '${OWNER}'`]);
  write(path.join(bin, "python"), [run("pretend-bridge.ts")]);
  write(path.join(dataDir, "bin", "bluebox-audio-tap"), [run("pretend-line.ts")]);
  write(path.join(dataDir, "bin", "bluebox-audio-route"), [
    'case "$1" in',
    `--list) echo '${JSON.stringify(devices)}';;`,
    '--call-sound) if [ -e "$M/picked-up" ]; then echo on; else echo off; fi;;',
    `--far-end) if [ $# = 2 ]; then exit 0; fi; ${run("pretend-speaker.ts")};;`,
    '--json|"") if [ -e "$M/microphone" ]; then MIC=$(/bin/cat "$M/microphone"); else MIC="Desk Mic"; fi; echo "{\\"input\\":\\"$MIC\\",\\"output\\":\\"Speakers\\"}";;',
    '*) printf %s "$1" > "$M/microphone"; log "microphone $1";;',
    "esac",
  ]);
  write(path.join(dataDir, "bin", "bluebox-phone-ui"), [
    'NONE=\'{"ok":false,"trusted":true,"error":"button_not_found","visibleButtons":[]}\'',
    `if [ "$1" = doctor ]; then echo '{"ok":true,"version":${String(helperVersion)},"trusted":true}'; exit 0; fi`,
    'if [ "$1" = status ]; then',
    '  if [ -e "$M/on-the-line" ]; then echo \'{"ok":true,"buttons":[{"title":"End"}]}\'',
    '  elif [ -e "$M/call-window" ]; then echo \'{"ok":true,"buttons":[{"title":"Call","inCallBanner":true,"clickToCall":true}]}\'',
    '  else echo \'{"ok":true,"buttons":[]}\'; fi; exit 0',
    "fi",
    'case "$3" in',
    '  dismiss) if [ ! -e "$M/call-window" ]; then echo "$NONE"; exit 4; fi; /bin/rm "$M/call-window"; log "call window closed";;',
    '  call) if [ ! -e "$M/call-window" ]; then echo "$NONE"; exit 4; fi; /bin/rm "$M/call-window"; log "call pressed"; : > "$M/on-the-line";;',
    '  *) if [ ! -e "$M/on-the-line" ]; then echo "$NONE"; exit 4; fi; /bin/rm -f "$M/on-the-line" "$M/picked-up"; log "end pressed";;',
    "esac",
    'echo \'{"ok":true}\'',
  ]);
}

function onlyPretendPrograms(python: string): void {
  const known = new Set([process.execPath, python]);
  const own = ChildProcess.prototype as unknown as { spawn: (this: ChildProcess, starting: Starting) => unknown };
  const { spawn: start } = own;
  const nameHere = (file: string): string => {
    if (known.has(file) || file.startsWith(`${folder}${path.sep}`)) return file;
    const here = path.join(bin, file === "/usr/bin/id" ? "id" : file);
    if (!file.includes(path.sep) || file === "/usr/bin/id") return fs.existsSync(here) ? here : NOTHING_LIKE_THAT;
    fs.appendFileSync(path.join(folder, "refused"), `${file}\n`);
    return NOTHING_LIKE_THAT;
  };
  own.spawn = function spawnHere(this: ChildProcess, starting: Starting) {
    return start.call(this, { ...starting, file: nameHere(starting.file) });
  };
}

const python = findPython();
onlyPretendPrograms(python);
Object.defineProperty(process, "platform", { value: "darwin" });
Object.assign(process.env, {
  HOME: folder,
  PATH: bin,
  BLUEBOX_VOICE_PYTHON: python,
  PYTHONPATH: path.join(REPO_ROOT, "packages/voice/test/fake-sound-card"),
  PYTHONDONTWRITEBYTECODE: "1",
  VITEST: "true",
  BLUEBOX_TEST_STOP_DIR: path.join(folder, "state-of-the-mac"),
});
Reflect.deleteProperty(process.env, "BLUEBOX_DATA_DIR");
for (const name of ["BLUEBOX_KEY", "BLUEBOX_SIP_HOST", "BLUEBOX_SIP_USER", "BLUEBOX_SIP_PASSWORD", "TWILIO_AUTH_TOKEN", "TELNYX_API_KEY", "TELNYX_PUBLIC_KEY", "BLUEBOX_TELEPHONY_SECRET"]) {
  process.env[name] = "";
}
const { HELPER_VERSION } = await import("@bluebox/phone");
furnish(HELPER_VERSION);
process.argv = [process.execPath, "bluebox", ...words, "--data-dir", dataDir];
await import("../src/main.ts");
