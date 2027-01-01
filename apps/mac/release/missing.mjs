// spec/mac/updates.md, "Story: Get Bluebox from the website and open it"
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { URL } from "node:url";

const SOON_DAYS = 14;
const DAY = 86_400_000;

export const CLICKS = {
  membership: [
    "This costs $99 a year. Open developer.apple.com/programs/enroll and sign in with your Apple Account. It needs two-factor sign-in.",
    "Choose Individual. Type your legal name exactly as on your ID, and pay with your own card.",
    "Wait for Apple's email. Apple says: if nothing came 24 hours after paying, write to them.",
  ],
  certificate: [
    "Free with the membership, about 3 minutes. Open Xcode, menu Xcode, Settings, Accounts.",
    "Press your account, then the team with your name, then Manage Certificates.",
    'Press + at the bottom left and choose "Developer ID Application". If it asks for an authority, take "G2 Sub-CA".',
    "Press Done. It stands in the list now and is good for one year. Your legal name is in it, and people who look closely can see it.",
    'If the line is gray: open developer.apple.com/account/resources/certificates, press +, choose "Developer ID Application", then "G2 Sub-CA", and follow the page.',
  ],
  profile: (name) => [
    "Free, about 3 minutes. Open account.apple.com, Sign-In and Security, App-Specific Passwords. Make one with the name Bluebox and copy it.",
    `Open Terminal and type: xcrun notarytool store-credentials ${name}`,
    "It asks for a path to an API key: only press Return. Then type your Apple Account email, paste the password, and type the team in brackets from the certificate.",
    "The password stays in the keychain of this Mac. Give it to nobody. When you change the password of your Apple Account, do this again.",
  ],
  agreement: ["Open developer.apple.com/account. If a box on top says that an agreement changed, read it and press Agree."],
  updateKey: (tools) => [
    `Once, 2 minutes. Open Terminal and type: "${path.join(tools, "bin/generate_keys")}"`,
    'It prints a line with "SUPublicEDKey". The long word below it goes into apps/mac/release/settings.json at "updateKey". It is no secret.',
    `Keep a copy of the secret half: "${path.join(tools, "bin/generate_keys")}" -x bluebox-update-key. Put that file into your password manager, then delete it.`,
  ],
  sparkle: ({ version, archive, sha256 }) => [
    `Get ${archive} (16 MB, free, MIT license).`,
    `Its checksum must be ${sha256}. Unpack it and name the folder with --sparkle. The version is ${version}.`,
  ],
  bucket: ({ bucket, downloads }) => [
    "Open dash.cloudflare.com, Storage & databases, R2, Overview. The first time it asks for a payment method. The first 10 GB and ten million downloads a month are free.",
    `Press Create bucket and call it ${bucket}.`,
    `Open the bucket, Settings, Custom Domains, Add. Type ${new URL(downloads).host}, Continue, Connect Domain. After some minutes it says Active.`,
  ],
  names: (names) => [
    `Say yes to these names: ${Object.values(names).join(", ")}. After the first copy is out they can never change, or everybody has to allow everything again.`,
    'Then "namesAreFinal" in apps/mac/release/settings.json becomes true.',
  ],
};

const point = (name, isDone, words, how = [], who = "Nubs") => ({ name, isDone, words, how: isDone === true ? [] : how, who });

export function readIdentities(words) {
  return [...words.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/gm)].map(([, hash, name]) => ({ hash, name, team: /\(([A-Z0-9]{10})\)$/.exec(name)?.[1] ?? "" }));
}

export function readCertificates(pem) {
  return [...pem.matchAll(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)].map(([one]) => {
    const certificate = new X509Certificate(one);
    return {
      hash: certificate.fingerprint.replaceAll(":", ""),
      isFromG2: /(?:^|\n)OU=G2(?:\n|$)/.test(certificate.issuer),
      endsAt: Date.parse(certificate.validTo),
    };
  });
}

export function pickCertificate(identities, certificates, now) {
  return identities
    .filter(({ name }) => name.startsWith("Developer ID Application: "))
    .flatMap((identity) => certificates.filter(({ hash }) => hash === identity.hash).map((certificate) => ({ ...identity, ...certificate })))
    .filter(({ endsAt }) => endsAt > now)
    .sort((a, b) => Number(b.isFromG2) - Number(a.isFromG2) || b.endsAt - a.endsAt)[0];
}

export function findCertificate({ run, now }) {
  const identities = readIdentities(run("security", ["find-identity", "-v", "-p", "codesigning"], { mayFail: true }).out);
  const certificates = readCertificates(run("security", ["find-certificate", "-a", "-c", "Developer ID Application", "-p"], { mayFail: true }).out);
  return { identities, certificate: pickCertificate(identities, certificates, now) };
}

function certificatePoints({ identities, certificate }, now) {
  const isMember = identities.some(({ name }) => /^(?:Apple Distribution|Developer ID)/.test(name));
  const member = isMember
    ? point("Membership at Apple", true, "It was paid: this Mac has a certificate that only members get.")
    : point("Membership at Apple", false, "No certificate of a paid membership is on this Mac.", CLICKS.membership);
  if (certificate === undefined) {
    return [member, point("Certificate", false, 'This Mac has no "Developer ID Application" certificate. Without it macOS refuses the app on every other Mac.', CLICKS.certificate)];
  }
  const days = Math.floor((certificate.endsAt - now) / DAY);
  const ends = new Date(certificate.endsAt).toISOString().slice(0, 10);
  return [
    member,
    days < SOON_DAYS
      ? point("Certificate", false, `It ends in ${String(days)} days, on ${ends}. Make a new one now. People who have Bluebox notice nothing.`, CLICKS.certificate)
      : point("Certificate", true, `It is there and good until ${ends}.`),
  ];
}

function profilePoint({ run, settings, asksApple }) {
  const name = settings.keychainProfile;
  if (!asksApple) return point("Password for Apple's check", undefined, "Not looked at. Add --ask-apple to try it. That sends nothing but the sign-in.", CLICKS.profile(name));
  const done = run("xcrun", ["notarytool", "history", "--keychain-profile", name, "--output-format", "json"], { mayFail: true });
  if (done.status === 0) return point("Password for Apple's check", true, "Apple knows it.");
  return /agreement/i.test(done.err)
    ? point("Agreement with Apple", false, "Apple wants a yes to a newer agreement first.", CLICKS.agreement)
    : point("Password for Apple's check", false, "Apple does not know this Mac yet.", CLICKS.profile(name));
}

export function whatIsMissing({ here, run, now, settings, sparkle, isMac, asksApple = false }) {
  const read = (file) => (fs.existsSync(path.join(here, file)) ? fs.readFileSync(path.join(here, file), "utf8") : "");
  const app = fs.existsSync(path.join(here, "Sources/Bluebox"))
    ? fs.globSync("Sources/Bluebox/**/*.swift", { cwd: here }).map((file) => read(file)).join("\n")
    : "";
  const { version } = JSON.parse(read("../../package.json"));
  const changes = run("git", ["-C", here, "status", "--porcelain"], { mayFail: true });
  const hasTools = sparkle !== undefined && fs.existsSync(path.join(sparkle, "bin/generate_appcast")) && fs.existsSync(path.join(sparkle, "Sparkle.framework"));
  const us = "the builders";
  return [
    ...(isMac
      ? [
          point("Apple's tools", run("xcrun", ["--find", "notarytool"], { mayFail: true }).status === 0, "Xcode with notarytool and stapler.", ["Install Xcode from the App Store and open it once."]),
          ...certificatePoints(findCertificate({ run, now }), now),
          profilePoint({ run, settings, asksApple }),
        ]
      : [point("A Mac", false, "Sealing needs a Mac with Xcode. Here only the files are looked at.", [], us)]),
    point("Names for ever", settings.namesAreFinal, "The names by which macOS knows Bluebox.", CLICKS.names(settings.names)),
    point("Sparkle's tools", hasTools, `The updater, version ${settings.sparkle.version}.`, CLICKS.sparkle(settings.sparkle)),
    point("Key for updates", /^[A-Za-z0-9+/]{43}=$/.test(settings.updateKey), "The key that seals every update.", CLICKS.updateKey(sparkle ?? "Sparkle")),
    point("The app looks for newer versions", /^import Sparkle$/m.test(app) && read("Package.swift").includes(`"${settings.sparkle.version}"`), "A copy without this can never be repaired from afar, so it must be in the very first one.", ["Take apps/mac/release/app/Updates.swift into the app. Its first lines say how."], us),
    point("Own sound part", /static let isOffered = true/.test(read("Sources/BlueboxKit/SoundPart.swift")), "Without it a stranger needs BlackHole, and gets stuck there.", ["Hear one real call through it, then switch SoundPart.isOffered on."], us),
    point("What is new", read(`release/notes/${version}.txt`).trim() !== "", `A few plain sentences for people, for Bluebox ${version}.`, [`Write apps/mac/release/notes/${version}.txt.`], us),
    point("Nothing left lying around", changes.status === 0 && changes.out.trim() === "", "Every change is committed, so that what people have can be found again.", ["Commit first."], us),
  ];
}

export function sayMissing(points) {
  const lines = points.flatMap(({ name, isDone, words, how, who }) => [
    `${isDone === true ? "ok     " : isDone === undefined ? "?      " : "missing"}  ${name}. ${words}${isDone === true ? "" : ` (${who})`}`,
    ...how.map((step, at) => `           ${String(at + 1)}. ${step}`),
  ]);
  const open = points.filter(({ isDone }) => isDone !== true);
  return [...lines, "", open.length === 0 ? "Nothing is missing. Next: release.mjs make" : `${String(open.length)} of ${String(points.length)} are open. Of these ${String(open.filter(({ who }) => who === "Nubs").length)} only Nubs can do.`];
}
