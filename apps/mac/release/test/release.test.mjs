// spec/mac/updates.md, "Story: Get Bluebox from the website and open it"
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import { readFeed, whatIsWrongWithTheFeed, whyNotNext } from "../feed.mjs";
import { pickCertificate, readCertificates, readIdentities, sayMissing, whatIsMissing } from "../missing.mjs";
import { addressesToKeep, askedAddresses, feed, look, make, online, put, sayApplesAnswer, send, takeBack } from "../release.mjs";
import { PARTS, readRights, readSeal, whatIsWrong } from "../seal.mjs";
import { DAY, HERE, MAKER, NEW_CERTIFICATE, NEW_HASH, NOW, OLD_CERTIFICATE, SETTINGS, TEAM, rehearsal, temporary } from "./rig.mjs";

const NODE_AS_ITS_MAKERS_SEALED_IT = `Identifier=node
CodeDirectory v=20500 size=1142416 flags=0x10000(runtime) hashes=35690+7 location=embedded
Authority=Developer ID Application: Node.js Foundation (HX7739G8FX)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=Oct 27, 2026 at 6:15:33 PM
TeamIdentifier=HX7739G8FX
`;
const AS_A_TRIAL = `Identifier=dev.bluebox.trial.mac
CodeDirectory v=20400 size=2286 flags=0x2(adhoc) hashes=61+7 location=embedded
Signature=adhoc
TeamIdentifier=not set
`;

function onShelf(options = {}) {
  const shelf = options.shelf ?? path.join(temporary(), "shelf");
  const one = rehearsal({ ...options, shelf });
  make(one.t);
  send(one.t);
  return { ...one, shelf };
}

describe("The seal", () => {
  test("goes on every program, what is inside comes first and the app comes last", () => {
    const { t, did, seals } = rehearsal();
    make(t);
    const order = did.filter((line) => line.startsWith("codesign --force") && !line.endsWith(".dmg")).map((line) => line.split("next/Bluebox.app").at(-1));
    expect(order.at(-1)).toBe("");
    expect(order.indexOf("/Contents/Frameworks/Sparkle.framework/Versions/B/Updater.app")).toBeLessThan(order.indexOf("/Contents/Frameworks/Sparkle.framework"));
    for (const place of ["/Contents/Helpers/node", "/Contents/Resources/python/bin/python3.12", "/Contents/Resources/python/lib/python3.12/site-packages/numpy/core.so", "/Contents/Resources/BlueboxSound.driver", "/Contents/Helpers/BlueboxHelper.app", "/Contents/Frameworks/Sparkle.framework/Versions/B/Autoupdate"]) {
      expect(order).toContain(place);
    }
    expect(order.filter((place) => /MacOS|XPCServices|Current/.test(place))).toEqual([]);
    expect(did.filter((line) => line.startsWith("codesign --force")).every((line) => line.includes(`--sign ${NEW_HASH}`) && line.includes("--timestamp"))).toBe(true);
    const node = [...seals].find(([place]) => place.endsWith("Helpers/node"))?.[1];
    expect(readRights(node.rights)).toEqual(["com.apple.security.cs.allow-jit"]);
    expect(node.name).toBe("dev.bluebox.node");
  });

  test("gives each part the same rights as the build script does", () => {
    const script = fs.readFileSync(path.join(HERE, "scripts/build.sh"), "utf8");
    const files = { sound: "bundle/sound.entitlements", app: "bundle/app.entitlements" };
    const lines = [...script.matchAll(/^\s*sign --entitlements "([^"]+)"(?: -i "\$id\.(\w+)")? "([^"]+)"$/gm)];
    expect(lines).toHaveLength(4);
    for (const [, rights, name, place] of lines) {
      const part = PARTS[place === "$app" ? "" : place.replace("$contents", "Contents")];
      expect(part?.rights).toBe(rights === "$sound" ? files.sound : files.app);
      if (name !== undefined) expect(part.name).toBe(name);
    }
  });

  test("names what macOS already knows from the app's own files", () => {
    for (const [file, name] of [["bundle/Info.plist", "app"], ["bundle/Helper.plist", "helper"], ["bundle/Listener.plist", "listener"], ["sound/Info.plist", "sound"]]) {
      const written = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)</.exec(fs.readFileSync(path.join(HERE, file), "utf8"))?.[1];
      expect(written?.replace("@ID@", "dev.bluebox")).toBe(SETTINGS.names[name]);
    }
  });

  test("refuses the Node of its makers, a trial copy and a right nobody allowed", () => {
    const allowed = ["com.apple.security.cs.allow-jit"];
    const makers = readRights(`<key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.get-task-allow</key><true/>`);
    expect(whatIsWrong({ seal: readSeal(NODE_AS_ITS_MAKERS_SEALED_IT), rights: makers, allowed, name: "dev.bluebox.node", team: TEAM })).toEqual([
      `its maker is HX7739G8FX, not ${TEAM}`,
      "its name is node, not dev.bluebox.node",
      "it lets other programs in (com.apple.security.cs.disable-library-validation)",
      "it lets other programs in (com.apple.security.get-task-allow)",
    ]);
    expect(whatIsWrong({ seal: readSeal(AS_A_TRIAL), rights: ["com.apple.security.device.camera"], allowed, name: undefined, team: TEAM })).toEqual([
      "it is not sealed with a Developer ID certificate",
      `its maker is not set, not ${TEAM}`,
      "it is not guarded while it runs (hardened runtime)",
      "the seal has no time from Apple",
      "it has a right nobody allowed (com.apple.security.device.camera)",
    ]);
  });

  test("tries again when Apple's clock does not answer, and stops for everything else", () => {
    let tries = 0;
    const clock = rehearsal({ answers: { codesign: () => ((tries += 1), { status: 1, err: "The timestamp service is not available." }) } });
    expect(() => make(clock.t)).toThrow("timestamp service");
    expect(tries).toBe(3);
    tries = 0;
    const other = rehearsal({ answers: { codesign: () => ((tries += 1), { status: 1, err: "errSecInternalComponent" }) } });
    expect(() => make(other.t)).toThrow("errSecInternalComponent");
    expect(tries).toBe(1);
  });

  test("refuses a right that lets others in, even when somebody writes it into the list of allowed ones", () => {
    const { t } = rehearsal();
    fs.writeFileSync(path.join(t.here, "release/node.entitlements"), "<dict><key>com.apple.security.get-task-allow</key><true/></dict>");
    expect(() => make(t)).toThrow("Contents/Helpers/node: it lets other programs in (com.apple.security.get-task-allow)");
  });

  test("stops when a part does not start any more", () => {
    const { t } = rehearsal({ answers: { python3: () => ({ status: 1, err: "MemoryError" }) } });
    expect(() => make(t)).toThrow("Python with the sound does not start any more with the seal on: MemoryError");
  });
});

describe("What is missing", () => {
  const names = (points, isDone) => points.filter((one) => one.isDone === isDone).map(({ name }) => name);

  test("is said in plain words with the clicks, and never asks for a secret", () => {
    const { t, did } = rehearsal({ certificate: "none", settings: { ...SETTINGS, namesAreFinal: false, updateKey: "" } });
    const points = whatIsMissing(t);
    expect(names(points, false)).toEqual(["Certificate", "Names for ever", "Key for updates"]);
    expect(names(points, undefined)).toEqual(["Password for Apple's check"]);
    const words = sayMissing(points).join("\n");
    expect(words).toContain("ok       Membership at Apple. It was paid");
    expect(words).toContain('choose "Developer ID Application"');
    expect(words).toContain("4 of 11 are open. Of these 4 only Nubs can do.");
    expect(did.filter((line) => /-password|-g\b|-x\b|store-credentials|generate_keys/.test(line))).toEqual([]);
    expect(did.filter((line) => line.includes("notarytool history"))).toEqual([]);
  });

  test("builds nothing as long as something is missing", () => {
    const { t, did } = rehearsal({ certificate: "none" });
    expect(() => make(t)).toThrow(/Nothing was built\.[\s\S]*Developer ID Application/);
    expect(did.filter((line) => line.startsWith("build.sh"))).toEqual([]);
  });

  test("asks Apple only when told to, and knows a new agreement from a missing password", () => {
    const ask = (err) => {
      const { t } = rehearsal({ answers: { xcrun: (args) => (args[1] === "history" ? { status: 1, err } : "") } });
      return names(whatIsMissing({ ...t, asksApple: true }), false);
    };
    expect(ask("Error: No Keychain password item found for profile: bluebox")).toEqual(["Password for Apple's check"]);
    expect(ask("HTTP status code: 403. A required agreement is missing or has expired.")).toEqual(["Agreement with Apple"]);
  });

  test("takes the newest certificate of the new authority, and warns two weeks before its end", () => {
    const [fresh, old] = readCertificates(NEW_CERTIFICATE + OLD_CERTIFICATE);
    expect(fresh).toMatchObject({ hash: NEW_HASH, isFromG2: true });
    expect(old.isFromG2).toBe(false);
    const identities = readIdentities([`  1) ${old.hash} "${MAKER}"`, `  2) ${fresh.hash} "${MAKER}"`, `  3) ${"B".repeat(40)} "Apple Development: Test Person (ZZZZZ12345)"`].join("\n"));
    expect(identities.map(({ team }) => team)).toEqual([TEAM, TEAM, "ZZZZZ12345"]);
    expect(pickCertificate(identities, [old, fresh], NOW)?.hash).toBe(NEW_HASH);
    expect(pickCertificate(identities, [old, fresh], fresh.endsAt + 1)).toBeUndefined();
    const { t } = rehearsal();
    const soon = whatIsMissing({ ...t, now: fresh.endsAt - 13 * DAY });
    expect(soon.find(({ name }) => name === "Certificate")).toMatchObject({ isDone: false, words: expect.stringContaining("ends in 13 days") });
  });
});

describe("Apple's look", () => {
  test("puts a copy on the shelf only after a yes, with everything to find it again", () => {
    const { t, did, shelf } = onShelf();
    expect(fs.readdirSync(shelf).sort()).toEqual(["Bluebox-1.0.0.dmg", "Bluebox-1.0.0.json", "Bluebox-1.0.0.txt"]);
    expect(JSON.parse(fs.readFileSync(path.join(shelf, "Bluebox-1.0.0.json"), "utf8"))).toMatchObject({ version: "1.0.0", build: 202701151200, commit: "abc123", applesNumber: "apple-1", bytes: 14 });
    const steps = did.map((line) => line.split(" ").slice(0, 2).join(" "));
    expect(steps.slice(-6)).toEqual(["hdiutil verify", "xcrun notarytool", "xcrun notarytool", "xcrun stapler", "xcrun stapler", "spctl --assess"]);
    expect(did.find((line) => line.includes("notarytool submit"))).toContain("--keychain-profile bluebox --wait");
    expect(() => send(t)).toThrow("There is nothing to send");
  });

  test("says a no in plain words and leaves the shelf empty", () => {
    const { t, said } = rehearsal({ apple: "Invalid" });
    make(t);
    expect(() => send(t)).toThrow("Apple said no to this copy. Nothing went on the shelf.");
    expect(said.at(-1)).toBe("  Refused: Bluebox.app/Contents/Helpers/node: It lets other programs look inside. Take the right get-task-allow away.");
    expect(fs.existsSync(t.shelf)).toBe(false);
    expect(sayApplesAnswer({ issues: null })).toEqual([]);
  });

  test("keeps the copy when Apple needs longer", () => {
    const { t } = rehearsal({ apple: "In Progress" });
    make(t);
    expect(() => send(t)).toThrow(/not done yet\. Its number for this copy is apple-1/);
    expect(fs.existsSync(path.join(t.next, "Bluebox-1.0.0.dmg"))).toBe(true);
  });
});

// spec/mac/updates.md, "Story: Stay fresh without thinking about it / Going back means a newer number with the older program"
describe("The list of versions", () => {
  const nextOne = (shelf, version, build) => onShelf({ shelf, version, build });

  test("goes to our own Macs first and to everybody after that", async () => {
    const { t, shelf, said } = onShelf();
    feed(t, { everybody: false });
    expect(readFeed(fs.readFileSync(path.join(shelf, "feed.xml"), "utf8")).items).toMatchObject([{ version: "1.0.0", isEarly: true }]);
    said.length = 0;
    expect(await put(t)).toBe(false);
    expect(said.map((line) => line.trim().split("  ")[0])).toEqual(["Bluebox-1.0.0.dmg", "feed.xml", expect.stringContaining("Nothing was sent")]);
    feed(t, { everybody: true });
    said.length = 0;
    await put(t);
    expect(said.map((line) => line.trim().split("  ")[0]).slice(0, 3)).toEqual(["Bluebox-1.0.0.dmg", "Bluebox.dmg", "feed.xml"]);
  });

  test("a version that nobody tried yet does not slip to everybody with the one before it", () => {
    const { t, shelf } = onShelf();
    feed(t, { everybody: false });
    const second = nextOne(shelf, "1.0.1", 202701161200);
    feed(second.t, { everybody: true });
    expect(readFeed(fs.readFileSync(path.join(shelf, "feed.xml"), "utf8")).items.map(({ version, isEarly }) => [version, isEarly])).toEqual([["1.0.1", true], ["1.0.0", false]]);
  });

  test("a bad version goes off the list, and the good one comes back only with a higher number", () => {
    const { t, shelf } = onShelf();
    feed(t, { everybody: false });
    feed(t, { everybody: true });
    const bad = nextOne(shelf, "1.0.1", 202701161200);
    feed(bad.t, { everybody: false });
    feed(bad.t, { everybody: true });
    takeBack(bad.t, 202701161200);
    expect(readFeed(fs.readFileSync(path.join(shelf, "feed.xml"), "utf8")).items.map(({ version }) => version)).toEqual(["1.0.0"]);
    expect(fs.readdirSync(path.join(shelf, "taken-back")).sort()).toEqual(["Bluebox-1.0.1.dmg", "Bluebox-1.0.1.txt", "Bluebox202701161200-202701151200.delta"]);
    expect(bad.said.at(-1)).toContain("take commit abc123, give it a version above 1.0.1");
    expect(() => nextOne(shelf, "1.0.0", 202701171200)).toThrow("Bluebox 1.0.1 was made before");
    expect(() => nextOne(shelf, "1.0.2", 202701161200)).toThrow("nobody would get it");
    nextOne(shelf, "1.0.2", 202701171200);
    expect(() => takeBack(bad.t, 5)).toThrow("No version on the shelf has the number 5.");
  });

  test("compares versions as numbers", () => {
    const published = [{ version: "1.9.0", build: 1 }];
    expect(whyNotNext({ version: "1.10.0", build: 2 }, published)).toBeUndefined();
    expect(whyNotNext({ version: "1.8.9", build: 2 }, published)).toContain("1.9.0");
    expect(whyNotNext({ version: "1.9.0", build: 2 }, published)).toContain("1.9.0");
    expect(whyNotNext({ version: "2.0", build: 2 }, [])).toContain("three numbers");
  });

  test("never goes online without a seal, for another app, from another place or with another size", () => {
    const { t, shelf } = onShelf();
    feed(t, { everybody: false });
    const xml = fs.readFileSync(path.join(shelf, "feed.xml"), "utf8");
    const wrong = (text) => whatIsWrongWithTheFeed(readFeed(text), { app: "dev.bluebox.mac", downloads: SETTINGS.downloads, sizeOf: (name) => fs.statSync(path.join(shelf, name), { throwIfNoEntry: false })?.size });
    expect(wrong(xml)).toEqual([]);
    expect(wrong(xml.replace(/<!-- sparkle-signatures[\s\S]*/, ""))).toEqual([expect.stringContaining("no seal")]);
    expect(wrong(xml.replace("<sparkle:bundleIdentifier>dev.bluebox.mac", "<sparkle:bundleIdentifier>dev.other"))).toEqual(["The list is for dev.other, not for dev.bluebox.mac."]);
    expect(wrong(xml.replaceAll(SETTINGS.downloads, "https://elsewhere.example/"))[0]).toContain("is not at https://get.blueboxphone.com/mac/");
    expect(wrong(xml.replace('length="14"', 'length="15"'))).toEqual([expect.stringContaining("another size")]);
    expect(wrong(xml.replace(/ sparkle:edSignature="[^"]+"/, ""))).toEqual([expect.stringContaining("a file without a seal")]);
    expect(wrong(xml.replace(/.*hardwareRequirements.*\n/, ""))).toEqual([expect.stringContaining("needs an Apple chip")]);
  });
});

describe("Going online", () => {
  async function readyForAll() {
    const one = onShelf();
    feed(one.t, { everybody: false });
    feed(one.t, { everybody: true });
    one.did.length = 0;
    return one;
  }

  test("happens only for the owner who types the word, and the list goes last", async () => {
    const { t, did } = await readyForAll();
    await expect(put(t, { publish: true, owner: "someone@example.com" })).rejects.toThrow("Only someone@example.com may publish");
    expect(await put({ ...t, ask: () => Promise.resolve("yes") }, { publish: true, owner: "owner@example.com" })).toBe(false);
    expect(did.filter((line) => line.includes("r2 object put"))).toEqual([]);
    expect(await put(t, { publish: true, owner: "Owner@example.com" })).toBe(true);
    const sent = did.filter((line) => line.includes("r2 object put"));
    expect(sent.map((line) => line.split(" ")[4])).toEqual(["bluebox-downloads/mac/Bluebox-1.0.0.dmg", "bluebox-downloads/mac/Bluebox.dmg", "bluebox-downloads/mac/feed.xml"]);
    expect(sent.every((line) => line.endsWith("--remote in acc_1"))).toBe(true);
    expect(sent[0]).toContain("immutable");
    expect(sent[2]).toContain("max-age=300");
  });

  test("says how to make the place when nothing answers there", async () => {
    const { t, said } = await readyForAll();
    said.length = 0;
    expect(await put({ ...t, look: () => Promise.resolve(undefined) })).toBe(false);
    expect(said.join("\n")).toMatch(/Nothing answers at https:\/\/get\.blueboxphone\.com\/mac\/ yet[\s\S]*call it bluebox-downloads[\s\S]*Type get\.blueboxphone\.com, Continue, Connect Domain[\s\S]*Nothing was sent/);
  });

  test("never replaces a file that people have, and does not send it twice", async () => {
    const { t, did } = await readyForAll();
    const there = (size) => ({ ...t, look: (url) => Promise.resolve(url.endsWith("1.0.0.dmg") ? { status: 200, size, text: "" } : undefined) });
    await expect(put(there(15), { publish: true, owner: "owner@example.com" })).rejects.toThrow("online already with another content");
    await put(there(14), { publish: true, owner: "owner@example.com" });
    expect(did.filter((line) => line.includes("r2 object put")).map((line) => line.split(" ")[4])).toEqual(["bluebox-downloads/mac/Bluebox.dmg", "bluebox-downloads/mac/feed.xml"]);
  });

  test("is looked at from outside, together with the service", async () => {
    const { t, shelf, said } = await readyForAll();
    const missingRoutes = new Set();
    const server = http.createServer((req, res) => {
      const name = decodeURIComponent((req.url ?? "").replace(/^\/mac\//, ""));
      const file = path.join(shelf, name === "Bluebox.dmg" ? "Bluebox-1.0.0.dmg" : name);
      if (req.url?.startsWith("/mac/")) {
        const isThere = fs.existsSync(file);
        res.writeHead(isThere ? 200 : 404, isThere ? { "content-length": String(fs.statSync(file).size) } : {});
        res.end(isThere && req.method === "GET" ? fs.readFileSync(file) : undefined);
        return;
      }
      res.writeHead(missingRoutes.has(req.url) ? 404 : 401).end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => new Promise((resolve) => server.close(resolve)));
    const address = `http://127.0.0.1:${String(server.address().port)}`;
    const outside = (url, method) => look(url.replace("https://get.blueboxphone.com", address).replace("https://blueboxphone.com", address), method);
    said.length = 0;
    expect(await online({ ...t, look: outside })).toBe(true);
    expect(said[0]).toContain("Everything is online as it is on the shelf");
    missingRoutes.add("/v1/find");
    said.length = 0;
    expect(await online({ ...t, look: outside })).toBe(false);
    expect(said).toEqual(["The service does not know POST /v1/find, but Bluebox apps ask for it. Publish the service first."]);
    expect(await online({ ...t, look: (url, method) => (url.includes("/mac/") ? outside(url, method) : Promise.resolve(undefined)) })).toBe(false);
    expect(said.at(-1)).toBe("https://blueboxphone.com does not answer.");
  });
});

// spec/mac/updates.md, "Story: Stay fresh without thinking about it / An older Bluebox keeps working with a newer service"
describe("Older apps and a newer service", () => {
  test("the addresses come from the program itself", () => {
    const addresses = askedAddresses(fs.readFileSync(path.join(HERE, "../../packages/cli/src/hosted.ts"), "utf8"));
    expect(addresses).toEqual(expect.arrayContaining(["GET /v1/left", "GET /v1/voices", "POST /tts/bytes", "POST /v1/audio/transcriptions", "POST /v1/chat/completions", "POST /v1/find"]));
  });

  test("an old address is asked for until 90 days after the first app without it", () => {
    const versions = [
      { version: "1.0.0", asksFor: ["POST /v1/old", "GET /v1/left"], publishedAt: NOW - 200 * DAY },
      { version: "1.1.0", asksFor: ["GET /v1/left"], publishedAt: NOW - 89 * DAY },
      { version: "1.2.0", asksFor: ["GET /v1/left", "GET /v2/new"] },
    ];
    expect(addressesToKeep(versions, NOW)).toEqual([
      { address: "GET /v1/left", isNeededByTheNewest: true, wasPublished: true, daysSince: 0 },
      { address: "GET /v2/new", isNeededByTheNewest: true, wasPublished: false, daysSince: 0 },
      { address: "POST /v1/old", isNeededByTheNewest: false, wasPublished: true, daysSince: 89 },
    ]);
  });
});
