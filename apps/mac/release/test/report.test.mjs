// spec/mac/updates.md, "Story: Say what went wrong, only when I want to / A report says where it stopped and nothing about a call"
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { describe, expect, test } from "vitest";
import { reportOfLog, reportOfStop } from "../report.mjs";
import { HERE, temporary } from "./rig.mjs";

const PRIVATE = ["+14155550123", "Doctor Miller", "/Users/dave", "bbx_key_secret", "move the dentist", "dave@example.com"];
const [number, name, home, key, words, mail] = PRIVATE;

const HEAD = { app_name: "Bluebox", timestamp: "2027-01-15 11:02:03.00 -0800", app_version: "1.0.0", build_version: "202701151200", os_version: "macOS 26.2 (25C56)", bundleID: "dev.bluebox.mac", bug_type: "309", name: "Bluebox", incident_id: mail };
const BODY = {
  modelCode: "Mac15,3",
  userID: 501,
  procPath: `${home}/Applications/Bluebox.app/Contents/MacOS/Bluebox`,
  exception: { type: "EXC_CRASH", signal: "SIGABRT", message: words, codes: "0x0" },
  termination: { indicator: `Abort: ${number}`, namespace: "SIGNAL" },
  asi: { "libswiftCore.dylib": [`Fatal error: no call to ${name} at ${number}`] },
  faultingThread: 0,
  threads: [
    { triggered: true, name: words, queue: `calls ${number}`, frames: [
      { imageOffset: 4660, symbol: "swift_fatal", symbolLocation: 4, imageIndex: 1 },
      { imageOffset: 22136, symbol: "$s7Bluebox11SwitchboardC2goyyF", imageIndex: 0 },
      { imageOffset: 1, symbol: `call "${name}" ${mail}`, imageIndex: 2 },
      { imageOffset: `${number}`, imageIndex: 9 },
    ] },
  ],
  usedImages: [
    { name: "Bluebox", uuid: "0a1b2c3d-0a1b-0a1b-0a1b-0a1b2c3d4e5f", path: `${home}/Applications/Bluebox.app` },
    { name: "libswiftCore.dylib", path: "/usr/lib/swift/libswiftCore.dylib" },
    { name: `${name}.dylib`, path: home },
  ],
  somethingNewer: { key },
};
const ips = (head, body) => `${JSON.stringify(head)}\n${JSON.stringify(body, undefined, 2)}`;
const isClean = (report) => PRIVATE.filter((one) => report.includes(one));

describe("A report", () => {
  test("says where it stopped", () => {
    expect(reportOfStop(ips(HEAD, BODY))).toBe(`Program: Bluebox 1.0.0 (202701151200)
Mac: Mac15,3, macOS 26.2 (25C56)
Day: 2027-01-15
Kind: EXC_CRASH SIGABRT
Copy: 0a1b2c3d-0a1b-0a1b-0a1b-0a1b2c3d4e5f
Where it stopped:
  0  libswiftCore.dylib + 4660  swift_fatal
  1  Bluebox + 22136  $s7Bluebox11SwitchboardC2goyyF
  2  another part + 1
  3  another part`);
  });

  test("holds nothing about a call, wherever macOS puts it", () => {
    for (const secret of PRIVATE) {
      const poison = (value) =>
        typeof value === "string" ? secret : Array.isArray(value) ? value.map(poison) : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([one, inner]) => [one, poison(inner)])) : value;
      expect(isClean(reportOfStop(ips(poison(HEAD), poison(BODY))))).toEqual([]);
    }
  });

  test("of the program inside keeps the places in the code and drops the words of the error", () => {
    const log = `[2027-01-15T10:00:00Z] The program ended with 0.
Calling ${name} at ${number}
TypeError: Cannot read ${words} of ${mail}
    at callSomebody (file://${home}/Applications/Bluebox.app/Contents/Resources/program/cli/main.js:120:7)
    at async ${home}/x (${key})
    at async run (file:///Applications/Bluebox.app/Contents/Resources/program/cli/chunk-a1.js:9:1)
[2027-01-15T11:00:00Z] The program ended with 1.
Later words about ${name}`;
    const report = reportOfLog(log);
    expect(report).toBe(`The program inside ended with 1.
Kind: TypeError
Where it stopped:
  callSomebody  main.js:120:7
  run  chunk-a1.js:9:1`);
    expect(isClean(report)).toEqual([]);
    expect(reportOfLog("Nothing happened")).toBeUndefined();
  });

  test("is written by the program that lies in the app, and a broken file gives none", () => {
    const folder = temporary();
    const program = path.join(HERE, "release/report.mjs");
    fs.writeFileSync(path.join(folder, "a.ips"), ips(HEAD, BODY));
    fs.writeFileSync(path.join(folder, "b.ips"), "not a report");
    const good = spawnSync(process.execPath, [program, "stop", path.join(folder, "a.ips")], { encoding: "utf8" });
    expect(good.status).toBe(0);
    expect(good.stdout).toContain("Kind: EXC_CRASH SIGABRT");
    expect(spawnSync(process.execPath, [program, "stop", path.join(folder, "b.ips")], { encoding: "utf8" })).toMatchObject({ status: 1, stdout: "" });
  });
});
