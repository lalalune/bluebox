// spec/mac/updates.md, "Story: Say what went wrong, only when I want to / A report says where it stopped and nothing about a call"
import fs from "node:fs";
import process from "node:process";

const MOST_PLACES = 24;
const MOST_LINES = 12;
const VERSION = /^[0-9.]{1,20}$/;
const KIND = /^[A-Z][A-Z0-9_]{2,40}$/;
const PLACE = /^(?:[-+]\[[\w()]+ [\w:]+\]|[A-Za-z_$][\w$.:<>~]{1,200})$/;
const OUR_KEYS = /bbx_/i;
const FILE = /^(?:Bluebox|node|bluebox-[a-z-]+|python3?(?:\.12)?|lib[\w.+-]+|[A-Z]\w+)$/;

function shaped(value, shape) {
  return typeof value === "string" && shape.test(value) && !OUR_KEYS.test(value) ? value : undefined;
}

function parts(ips) {
  const at = ips.indexOf("\n");
  try {
    return [JSON.parse(ips.slice(0, at)), JSON.parse(ips.slice(at + 1))];
  } catch {
    return undefined;
  }
}

export function reportOfStop(ips) {
  const read = parts(ips);
  if (read === undefined) return undefined;
  const [head, body] = read;
  const images = Array.isArray(body.usedImages) ? body.usedImages : [];
  const stopped = Array.isArray(body.threads) ? (body.threads.find(({ triggered }) => triggered === true) ?? body.threads[body.faultingThread]) : undefined;
  const nameOf = (index) => shaped(images[index]?.name, FILE) ?? "another part";
  const own = images.find(({ name }) => name === head.app_name);
  const places = (stopped?.frames ?? []).slice(0, MOST_PLACES).map(({ imageIndex, imageOffset, symbol }, at) => {
    const offset = Number.isSafeInteger(imageOffset) ? ` + ${String(imageOffset)}` : "";
    return `  ${String(at)}  ${nameOf(imageIndex)}${offset}  ${shaped(typeof symbol === "string" && !/^[-+]/.test(symbol) ? symbol.split("(")[0] : symbol, PLACE) ?? ""}`.trimEnd();
  });
  return [
    `Program: ${shaped(head.app_name, FILE) ?? "a part"} ${shaped(head.app_version, VERSION) ?? ""} (${shaped(head.build_version, VERSION) ?? "no number"})`,
    `Mac: ${shaped(body.modelCode, /^[A-Za-z]+\d+,\d+$/) ?? "unknown"}, ${shaped(head.os_version, /^macOS [0-9.]+ \([0-9A-Za-z]+\)$/) ?? "unknown macOS"}`,
    `Day: ${shaped(String(head.timestamp ?? "").slice(0, 10), /^\d{4}-\d{2}-\d{2}$/) ?? "unknown"}`,
    `Kind: ${shaped(body.exception?.type, KIND) ?? "unknown"} ${shaped(body.exception?.signal, KIND) ?? ""}`.trimEnd(),
    `Copy: ${shaped(own?.uuid, /^[0-9a-fA-F-]{36}$/) ?? "unknown"}`,
    "Where it stopped:",
    ...(places.length > 0 ? places : ["  unknown"]),
  ].join("\n");
}

export function reportOfLog(log) {
  const lines = log.split("\n");
  const end = lines.findLastIndex((line) => /\] The program ended with -?\d+\.$/.test(line));
  if (end === -1) return undefined;
  const code = /ended with (-?\d+)\.$/.exec(lines[end])?.[1] ?? "";
  const before = lines.slice(0, end);
  const start = before.findLastIndex((line) => /\] The program ended with -?\d+\.$/.test(line)) + 1;
  const told = before.slice(start);
  const kinds = told.map((line) => /^(?:Uncaught )?([A-Z][A-Za-z]{2,40}Error|Error)\b/.exec(line)?.[1]).filter((kind) => kind !== undefined);
  const places = told
    .map((line) => /^\s+at (?:async )?(?:([\w$.<>]{1,120}) )?\(?(?:file:\/\/)?[^()]*\/([\w.-]+\.m?js):(\d+):(\d+)\)?$/.exec(line))
    .filter((place) => place !== null)
    .slice(-MOST_LINES)
    .map(([, name = "a function", file, line, column]) => `  ${name}  ${file}:${line}:${column}`);
  return [`The program inside ended with ${code}.`, `Kind: ${kinds.at(-1) ?? "unknown"}`, "Where it stopped:", ...(places.length > 0 ? places : ["  unknown"])].join("\n");
}

if (import.meta.main) {
  const [kind, file] = process.argv.slice(2);
  const read = { stop: reportOfStop, log: reportOfLog }[kind];
  const report = read === undefined || file === undefined ? undefined : read(fs.readFileSync(file, "utf8"));
  if (report === undefined) process.exitCode = 1;
  else process.stdout.write(`${report}\n`);
}
