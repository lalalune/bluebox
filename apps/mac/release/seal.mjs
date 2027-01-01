// spec/mac/updates.md, "Story: Get Bluebox from the website and open it / Only a copy that Apple has looked at is offered"
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";

const PROGRAM_STARTS = new Set(["cffaedfe", "feedfacf", "cafebabe", "cafebabf"]);
const HOLDS_OTHERS = /\.(?:app|xpc|driver|framework|bundle)$/;
const LETS_OTHERS_IN = [
  "com.apple.security.get-task-allow",
  "com.apple.security.cs.disable-library-validation",
  "com.apple.security.cs.allow-dyld-environment-variables",
  "com.apple.security.cs.disable-executable-page-protection",
];
const TRIES = 3;

export const PARTS = {
  "Contents/Helpers/node": { name: "node", rights: "release/node.entitlements" },
  "Contents/Resources/python/bin/python3.12": { name: "python", rights: "bundle/sound.entitlements" },
  "Contents/Helpers/bluebox-audio-route": { name: "route", rights: "bundle/sound.entitlements" },
  "Contents/Helpers/BlueboxListener.app": { name: "listener", rights: "bundle/sound.entitlements" },
  "Contents/Helpers/BlueboxHelper.app": { name: "helper" },
  "Contents/Resources/BlueboxSound.driver": { name: "sound" },
  "": { name: "app", rights: "bundle/app.entitlements" },
};

function isProgram(file) {
  const start = Buffer.alloc(4);
  const open = fs.openSync(file, "r");
  try {
    fs.readSync(open, start, 0, 4, 0);
  } finally {
    fs.closeSync(open);
  }
  return PROGRAM_STARTS.has(start.toString("hex"));
}

function mainProgramOf(holder, readPlist) {
  if (holder.endsWith(".framework")) return path.basename(holder, ".framework");
  return readPlist(path.join(holder, "Contents/Info.plist"), "CFBundleExecutable");
}

export function whatToSeal(app, readPlist) {
  const found = [];
  const walk = (folder) => {
    for (const entry of fs.readdirSync(path.join(app, folder), { withFileTypes: true })) {
      const place = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (HOLDS_OTHERS.test(entry.name)) found.push({ place, isHolder: true });
        walk(place);
      } else if (entry.isFile() && isProgram(path.join(app, place))) {
        found.push({ place, isHolder: false });
      }
    }
  };
  walk("");
  const holders = [...found.filter(({ isHolder }) => isHolder), { place: "", isHolder: true }];
  const isMain = ({ place, isHolder }) => {
    if (isHolder) return false;
    const nearest = holders.filter((one) => place.startsWith(one.place === "" ? "" : `${one.place}/`)).sort((a, b) => b.place.length - a.place.length)[0];
    const inside = path.relative(nearest.place, place);
    const isWhereItStarts = nearest.place.endsWith(".framework") ? /^(?:Versions\/[^/]+\/)?[^/]+$/ : /^Contents\/MacOS\/[^/]+$/;
    return isWhereItStarts.test(inside) && path.basename(place) === mainProgramOf(path.join(app, nearest.place), readPlist);
  };
  const deep = ({ place }) => (place === "" ? 0 : place.split("/").length);
  return [...found.filter((one) => !isMain(one)), { place: "", isHolder: true }].sort((a, b) => deep(b) - deep(a) || a.place.localeCompare(b.place));
}

export function sealAll({ app, here, names, identity, run, readPlist }) {
  const parts = whatToSeal(app, readPlist);
  for (const { place, isHolder } of parts) {
    const { name, rights } = PARTS[place] ?? {};
    const args = [
      "--force",
      ...["--sign", identity, "--options", "runtime", "--timestamp"],
      ...(rights === undefined ? [] : ["--entitlements", path.join(here, rights)]),
      ...(isHolder || name === undefined ? [] : ["--identifier", names[name]]),
      path.join(app, place),
    ];
    for (let tries = 1; ; tries += 1) {
      const done = run("codesign", args, { mayFail: true });
      if (done.status === 0) break;
      if (tries >= TRIES || !/timestamp/i.test(done.err)) throw new Error(`The seal did not go on ${place || "the app"}: ${done.err.trim()}`);
    }
  }
  return parts;
}

export function readSeal(words) {
  const all = (key) => [...words.matchAll(new RegExp(`^${key}=(.*)$`, "gm"))].map(([, value]) => value);
  return {
    name: all("Identifier")[0] ?? "",
    makers: all("Authority"),
    team: all("TeamIdentifier")[0] ?? "",
    isGuarded: /^CodeDirectory .*flags=0x[0-9a-f]+\([^)]*\bruntime\b[^)]*\)/m.test(words),
    hasTime: all("Timestamp").length > 0,
  };
}

export function readRights(xml) {
  return [...xml.matchAll(/<key>([^<]+)<\/key>\s*<true\s*\/>/g)].map(([, key]) => key).sort();
}

export function whatIsWrong({ seal, rights, allowed, name, team }) {
  const extra = rights.filter((right) => LETS_OTHERS_IN.includes(right) || !allowed.includes(right));
  return [
    ...(seal.makers[0]?.startsWith("Developer ID Application: ") ? [] : ["it is not sealed with a Developer ID certificate"]),
    ...(seal.team === team ? [] : [`its maker is ${seal.team || "nobody"}, not ${team}`]),
    ...(seal.isGuarded ? [] : ["it is not guarded while it runs (hardened runtime)"]),
    ...(seal.hasTime ? [] : ["the seal has no time from Apple"]),
    ...(name === undefined || seal.name === name ? [] : [`its name is ${seal.name}, not ${name}`]),
    ...extra.map((right) => (LETS_OTHERS_IN.includes(right) ? `it lets other programs in (${right})` : `it has a right nobody allowed (${right})`)),
  ];
}

export function proveSeals({ app, here, names, team, run, readPlist }) {
  const wrong = whatToSeal(app, readPlist).flatMap(({ place }) => {
    const { name, rights } = PARTS[place] ?? {};
    const file = path.join(app, place);
    const seal = readSeal(run("codesign", ["-dvvv", file]).err);
    const has = readRights(run("codesign", ["-d", "--entitlements", "-", "--xml", file]).out);
    const allowed = rights === undefined ? [] : readRights(fs.readFileSync(path.join(here, rights), "utf8"));
    return whatIsWrong({ seal, rights: has, allowed, name: name === undefined ? undefined : names[name], team }).map((words) => `${place || "The app"}: ${words}`);
  });
  if (wrong.length > 0) throw new Error(["This copy must not go out:", ...wrong].join("\n  "));
  run("codesign", ["--verify", "--deep", "--strict", app]);
}

const PYTHON_TRY = `
import cffi, numpy, sounddevice
call = cffi.FFI().callback("int(int)", lambda n: n + 1)
assert call(1) == 2 and numpy.arange(3).sum() == 3
print("ok")
`;
const NODE_TRY = `
const add = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
console.log(add instanceof WebAssembly.Module && new Function("return 1")() === 1 ? "ok" : "no");
`;

export function startSealed({ app, run, home }) {
  const env = { HOME: home, BLUEBOX_DATA_DIR: path.join(home, "data"), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", PYTHONDONTWRITEBYTECODE: "1" };
  for (const [words, file, args] of [
    ["Python with the sound", "Contents/Resources/python/bin/python3", ["-c", PYTHON_TRY]],
    ["Node", "Contents/Helpers/node", ["-e", NODE_TRY]],
  ]) {
    const done = run(path.join(app, file), args, { env, onlyThisEnv: true, mayFail: true });
    if (done.status !== 0 || done.out.trim() !== "ok") throw new Error(`${words} does not start any more with the seal on: ${done.err.trim() || done.out.trim()}`);
  }
}
