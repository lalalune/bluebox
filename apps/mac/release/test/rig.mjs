import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { onTestFinished } from "vitest";

export const HERE = path.resolve(import.meta.dirname, "../..");
export const TEAM = "ABCDE12345";
export const MAKER = `Developer ID Application: Test Person (${TEAM})`;
export const KEY = Buffer.alloc(32, 9).toString("base64");
export const SETTINGS = { ...JSON.parse(fs.readFileSync(path.join(HERE, "release/settings.json"), "utf8")), namesAreFinal: true, updateKey: KEY };
export const NEW_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIDPDCCAiQCCQDKFVkZtjVXZjANBgkqhkiG9w0BAQsFADBgMTswOQYDVQQDDDJE
ZXZlbG9wZXIgSUQgQXBwbGljYXRpb246IFRlc3QgUGVyc29uIChBQkNERTEyMzQ1
KTEUMBIGA1UECgwLVGVzdCBQZXJzb24xCzAJBgNVBAsMAkcyMB4XDTI2MTIzMTA5
MzE1OVoXDTI3MTIzMTA5MzE1OVowYDE7MDkGA1UEAwwyRGV2ZWxvcGVyIElEIEFw
cGxpY2F0aW9uOiBUZXN0IFBlcnNvbiAoQUJDREUxMjM0NSkxFDASBgNVBAoMC1Rl
c3QgUGVyc29uMQswCQYDVQQLDAJHMjCCASIwDQYJKoZIhvcNAQEBBQADggEPADCC
AQoCggEBAKvZn7JRwC5VmTnSsHKGFWm/7NDekNOLOtR9CorLzo+o0BcgFTNgEgh2
cVAkS0vSuvYWp173FIpoD4Ii16T3zggNeAbjdgj4nyyS28af3GjAMaK/l4j2Ndbj
3ey6XJMSx9MnuxC0OiQpQaUygVAwd0dKwcnQ4Pa+0ffu1uIn+g01eJCBGik7w4II
tAIYNnal4qDOwmzUf81Ei+iK53lZNCF9icII0VVBz3T2oEF/CN6O/3/ZY0jtTWVg
S7l33y0BBJ4aXEfw7eLgT64RymsAV1JlUFuULsfcIhFbectlgUrswK2AT1VMuLY3
ywlQCism1o8YqHoOj+kqRZJYUdrynmkCAwEAATANBgkqhkiG9w0BAQsFAAOCAQEA
PMup635UW42VnzCwDKhkF89itCiaEAyG4gNGwpL1McYxNq6IoghfF7Fda8q4w/bv
V+tIHf1tEX1D2ktIS+Lx3gbtxM+d1tt4iz+7k6wN8wz2APxAO0ka0J/fDkuT3fRo
9QMbPUUMHZgUjucEUJb4/wReGnbNXHNizndBjmeINIuz/6r9fOJ+AqSARae5FwHq
lutUdNAUnKUKqlWBWE7a5IQIpw1DKENv5QYa52TmnvBo/fZmqHi71tcdAWEftWji
yXOTUWfv1hJTrq9ReCWBY8atzuCTrjCg1SPs1WmTGibS45nmYuvJozmCVfQ/QwpM
+UIWSGUJ1XOVj4YdQDyJSA==
-----END CERTIFICATE-----
`;
export const OLD_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIDcjCCAloCCQDsXJJIoOAbQjANBgkqhkiG9w0BAQsFADB7MTswOQYDVQQDDDJE
ZXZlbG9wZXIgSUQgQXBwbGljYXRpb246IFRlc3QgUGVyc29uIChBQkNERTEyMzQ1
KTEUMBIGA1UECgwLVGVzdCBQZXJzb24xJjAkBgNVBAsMHUFwcGxlIENlcnRpZmlj
YXRpb24gQXV0aG9yaXR5MB4XDTI2MTIzMTA5MzE1OVoXDTI3MDEzMDA5MzE1OVow
ezE7MDkGA1UEAwwyRGV2ZWxvcGVyIElEIEFwcGxpY2F0aW9uOiBUZXN0IFBlcnNv
biAoQUJDREUxMjM0NSkxFDASBgNVBAoMC1Rlc3QgUGVyc29uMSYwJAYDVQQLDB1B
cHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTCCASIwDQYJKoZIhvcNAQEBBQAD
ggEPADCCAQoCggEBAMwA5SgmXVcV67k2et2SpeQEL/3kDcfm91Lyzi7fUeQpYBeE
YcAdMG5LyI9H6Cqp4JgLYvXeqVwBBbrYzGI3u8gzOqZaAg0gSQBkmY0RGhnhflet
2z1dTXKJPOBGWBeVyhtBgmbVavwq2cYWz3vSygqViIXTwMg5d4EhI4TdiyFV/ykg
Iw7/jWZfKH2uH+UB9QZUXVH5D27LnZ5z+4cHIqrW0p0rmw1WLtuW8zLiRitOcItb
JdAltrY61phdlhImrNMoYVIc6DvF9h/KY/OOiCM+W0KiZFV1KJ7ofvUfv9OKBBVk
FmFWhU5HRdcR64+OlRHKKr1ZrIthqz5cQ7HDTRkCAwEAATANBgkqhkiG9w0BAQsF
AAOCAQEAudGxk/EpczVJhvC2ZlpA+vWJMAvseNsh9fV5B9Fr0pFXc/cHdFAAZBRp
+898mETRd0CDJ7ZlIt8dWx3/bWVL//WoBfFWUBWf9tZ6v6/gxqiAkVmKa82GqFF2
q4FxDh0TDp9eNUbXO8TzAobNA7M6QlSlgmhDkDePB7SflE9awF+6LYz36ATvsPSe
Lmf64oZ3hc0yJwm0ELXBwWaWoIrc3VVkrJnfA8p0FfAH35v1aLkA6VtbXG2VyCb6
HXmlH43Qh5brAbib0BBXD/kwf4RlNA5njtFK60i07m+q41pk3fekZUG83T+mSLkY
7Q5ustwjvwTAW4xYtSiI8ERoE6d1vw==
-----END CERTIFICATE-----
`;
export const NEW_HASH = "D9C9115F8FA24477EC17E05B44117E682DC8C5C4";
export const NOW = Date.parse("2027-01-15T12:00:00Z");
export const DAY = 86_400_000;

const PROGRAM = Buffer.from("cffaedfe0c00000100000000", "hex");
const SEAL = Buffer.alloc(64, 7).toString("base64");

export function temporary() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-release-"));
  onTestFinished(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

export function put(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content === "program" ? PROGRAM : content);
  }
}

const info = (main, name, extra = {}) => JSON.stringify({ CFBundleExecutable: main, CFBundleIdentifier: name, ...extra });

export function pretendApp(app, { version = "1.0.0", build = 202701151200 } = {}) {
  put(app, {
    "Contents/Info.plist": info("Bluebox", "dev.bluebox.mac", { CFBundleShortVersionString: version, CFBundleVersion: String(build) }),
    "Contents/MacOS/Bluebox": "program",
    "Contents/Helpers/node": "program",
    "Contents/Helpers/bluebox-audio-route": "program",
    "Contents/Helpers/BlueboxHelper.app/Contents/Info.plist": info("bluebox-phone-ui", "dev.bluebox.helper"),
    "Contents/Helpers/BlueboxHelper.app/Contents/MacOS/bluebox-phone-ui": "program",
    "Contents/Helpers/BlueboxListener.app/Contents/Info.plist": info("bluebox-audio-tap", "dev.bluebox.listener"),
    "Contents/Helpers/BlueboxListener.app/Contents/MacOS/bluebox-audio-tap": "program",
    "Contents/Resources/bluebox": "#!/bin/sh\n",
    "Contents/Resources/python/bin/python3.12": "program",
    "Contents/Resources/python/lib/libpython3.12.dylib": "program",
    "Contents/Resources/python/lib/python3.12/site-packages/numpy/core.so": "program",
  });
  fs.symlinkSync("python3.12", path.join(app, "Contents/Resources/python/bin/python3"));
}

export function pretendDriver(driver) {
  put(driver, { "Contents/Info.plist": info("BlueboxSound", "dev.bluebox.sound"), "Contents/MacOS/BlueboxSound": "program" });
}

export function pretendSparkle(folder) {
  put(folder, {
    "bin/generate_appcast": "tool",
    "Sparkle.framework/Versions/B/Sparkle": "program",
    "Sparkle.framework/Versions/B/Autoupdate": "program",
    "Sparkle.framework/Versions/B/Updater.app/Contents/Info.plist": info("Updater", "org.sparkle-project.Sparkle.Updater"),
    "Sparkle.framework/Versions/B/Updater.app/Contents/MacOS/Updater": "program",
    "Sparkle.framework/Versions/B/XPCServices/Downloader.xpc/Contents/Info.plist": info("Downloader", "org.sparkle-project.Downloader"),
    "Sparkle.framework/Versions/B/XPCServices/Downloader.xpc/Contents/MacOS/Downloader": "program",
  });
  fs.symlinkSync("B", path.join(folder, "Sparkle.framework/Versions/Current"));
  fs.symlinkSync("Versions/Current/Sparkle", path.join(folder, "Sparkle.framework/Sparkle"));
  fs.symlinkSync("Versions/Current/XPCServices", path.join(folder, "Sparkle.framework/XPCServices"));
}

const readPlist = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

const item = ({ version, build, channel, changes, downloads, size }) => `        <item>
            <title>${version}</title>
            <link>https://blueboxphone.com</link>
            <sparkle:version>${String(build)}</sparkle:version>
            <sparkle:shortVersionString>${version}</sparkle:shortVersionString>
${channel === undefined ? "" : `            <sparkle:channel>${channel}</sparkle:channel>\n`}            <sparkle:minimumSystemVersion>14.4</sparkle:minimumSystemVersion>
            <sparkle:hardwareRequirements>arm64</sparkle:hardwareRequirements>
            <enclosure url="${downloads}Bluebox-${version}.dmg" length="${String(size)}" type="application/octet-stream" sparkle:edSignature="${SEAL}"/>
            <sparkle:deltas>
${changes.map((from) => `                <enclosure url="${downloads}Bluebox${String(build)}-${String(from)}.delta" sparkle:deltaFrom="${String(from)}" length="5" type="application/octet-stream" sparkle:edSignature="${SEAL}"/>\n`).join("")}            </sparkle:deltas>
        </item>
`;

export function pretendFeedTool(args) {
  const shelf = args.at(-1);
  const file = args[args.indexOf("-o") + 1];
  const downloads = args[args.indexOf("--download-url-prefix") + 1];
  const channel = args[args.indexOf("--channel") + 1];
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const images = fs.readdirSync(shelf).filter((name) => name.endsWith(".dmg"));
  const receipts = images.map((name) => readPlist(path.join(shelf, name.replace(".dmg", ".json")))).sort((a, b) => b.build - a.build);
  const kept = [...before.matchAll(/[ \t]*<item>[\s\S]*?<\/item>\n/g)].map(([one]) => one);
  const items = receipts.map(({ version, build }, at) => {
    const old = kept.find((one) => one.includes(`<sparkle:version>${String(build)}<`));
    if (old !== undefined) return old;
    const changes = receipts.slice(at + 1).map((one) => one.build);
    for (const from of changes) fs.writeFileSync(path.join(shelf, `Bluebox${String(build)}-${String(from)}.delta`), "small");
    return item({ version, build, channel, changes, downloads, size: fs.statSync(path.join(shelf, `Bluebox-${version}.dmg`)).size });
  });
  fs.writeFileSync(
    file,
    `<?xml version="1.0" standalone="yes"?>
<rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" version="2.0">
    <channel>
        <title>Bluebox</title>
        <sparkle:bundleIdentifier>dev.bluebox.mac</sparkle:bundleIdentifier>
${items.join("")}    </channel>
</rss>
<!-- sparkle-signatures:
edSignature: ${SEAL}
length: 100
-->
`,
  );
}

export function rehearsal({ version = "1.0.0", build = 202701151200, apple = "Accepted", certificate = "new", settings = SETTINGS, answers = {}, typed = "publish", shelf } = {}) {
  const root = temporary();
  const here = path.join(root, "apps/mac");
  const did = [];
  const said = [];
  const seals = new Map();
  put(root, {
    "package.json": JSON.stringify({ version }),
    "packages/cli/src/hosted.ts": fs.readFileSync(path.join(HERE, "../../packages/cli/src/hosted.ts"), "utf8"),
    "apps/mac/Package.swift": `.package(url: "https://github.com/sparkle-project/Sparkle", exact: "${SETTINGS.sparkle.version}")`,
    "apps/mac/Sources/Bluebox/Updates.swift": "import Sparkle\n",
    "apps/mac/Sources/BlueboxKit/SoundPart.swift": "public static let isOffered = true\n",
    [`apps/mac/release/notes/${version}.txt`]: "It is new.\n",
    "apps/mac/release/report.mjs": "report",
    "apps/mac/release/node.entitlements": fs.readFileSync(path.join(HERE, "release/node.entitlements"), "utf8"),
    "apps/mac/bundle/app.entitlements": fs.readFileSync(path.join(HERE, "bundle/app.entitlements"), "utf8"),
    "apps/mac/bundle/sound.entitlements": fs.readFileSync(path.join(HERE, "bundle/sound.entitlements"), "utf8"),
  });
  const sparkle = path.join(root, "sparkle");
  pretendSparkle(sparkle);
  const known = {
    git: (args) => (args.includes("rev-parse") ? "abc123\n" : ""),
    security: (args) =>
      args[0] === "find-identity"
        ? [`  1) ${"A".repeat(40)} "Apple Distribution: Test Person (${TEAM})"`, ...(certificate === "none" ? [] : [`  2) ${NEW_HASH} "${MAKER}"`])].join("\n")
        : certificate === "none"
          ? ""
          : NEW_CERTIFICATE,
    "build.sh": (args) => {
      const out = args[args.indexOf("--out") + 1];
      if (path.basename(out) === "sound") pretendDriver(path.join(out, "BlueboxSound.driver"));
      else pretendApp(path.join(out, "Bluebox.app"), { version, build });
      return "";
    },
    ditto: ([from, to]) => {
      fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
      return "";
    },
    plutil: (args) => {
      if (args[0] === "-extract") return readPlist(args.at(-1))[args[1]];
      fs.writeFileSync(args.at(-1), JSON.stringify({ ...readPlist(args.at(-1)), [args[1]]: args[3] }));
      return "";
    },
    codesign: (args) => {
      const target = args.at(-1);
      if (args.includes("--force")) {
        const rights = args.includes("--entitlements") ? fs.readFileSync(args[args.indexOf("--entitlements") + 1], "utf8") : "";
        const plist = path.join(target, "Contents/Info.plist");
        const name = args.includes("--identifier") ? args[args.indexOf("--identifier") + 1] : fs.existsSync(plist) ? readPlist(plist).CFBundleIdentifier : path.basename(target);
        seals.set(target, { rights, name });
        return "";
      }
      const seal = seals.get(target);
      if (args[0] === "-d") return seal.rights;
      if (args[0] === "-dvvv") {
        return { err: `Identifier=${seal.name}\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded\nAuthority=${MAKER}\nAuthority=Developer ID Certification Authority\nTimestamp=Jan 15, 2027 at 1:00:00 PM\nTeamIdentifier=${TEAM}\n` };
      }
      return "";
    },
    python3: () => "ok\n",
    node: () => "ok\n",
    hdiutil: (args) => {
      if (args[0] === "create") fs.writeFileSync(args.at(-1), `image of ${version}`);
      return "";
    },
    xcrun: (args) => {
      if (args[1] === "submit") return JSON.stringify({ id: "apple-1", status: apple, message: "" });
      if (args[1] === "log") {
        return JSON.stringify(
          apple === "Accepted"
            ? { status: apple, issues: null }
            : { status: apple, issues: [{ severity: "error", path: "Bluebox.app/Contents/Helpers/node", message: "The executable requests the com.apple.security.get-task-allow entitlement." }] },
        );
      }
      return "";
    },
    spctl: () => "",
    generate_appcast: (args) => {
      pretendFeedTool(args);
      return "";
    },
    ...answers,
  };
  const t = {
    here,
    next: path.join(root, "next"),
    shelf: shelf ?? path.join(root, "shelf"),
    sparkle,
    settings,
    asksApple: false,
    now: NOW,
    isMac: true,
    run: (command, args, { mayFail = false } = {}) => {
      const name = path.basename(command);
      did.push([name, ...args].join(" ").replaceAll(`${root}/`, ""));
      const given = known[name](args);
      const answer = { status: 0, out: "", err: "", ...(typeof given === "string" ? { out: given } : given) };
      if (answer.status !== 0 && !mayFail) throw new Error(`This did not work: ${name} ${answer.err}`);
      return answer;
    },
    wrangler: (args, env = {}) => {
      did.push(`wrangler ${args.join(" ")}${env.CLOUDFLARE_ACCOUNT_ID === undefined ? "" : ` in ${env.CLOUDFLARE_ACCOUNT_ID}`}`.replaceAll(`${root}/`, ""));
      return args[0] === "whoami" ? JSON.stringify({ loggedIn: true, email: "owner@example.com", accounts: [{ id: "acc_1", name: "Mine" }] }) : "";
    },
    look: () => Promise.resolve({ status: 404, size: Number.NaN, text: "" }),
    ask: () => Promise.resolve(typed),
    say: (text) => said.push(text),
  };
  return { t, did, said, seals, root };
}
