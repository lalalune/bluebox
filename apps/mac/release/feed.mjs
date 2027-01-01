// spec/mac/updates.md, "Story: Stay fresh without thinking about it / Going back means a newer number with the older program"
import { mayGetTheNumber } from "../gen/mac__updates.ts";

const ITEM = /[ \t]*<item>[\s\S]*?<\/item>\n?/g;
const EARLY = /[ \t]*<sparkle:channel>\s*early\s*<\/sparkle:channel>\n?/;
const NAMESPACE = "http://www.andymatuschak.org/xml-namespaces/sparkle";

const inside = (xml, tag) => new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml)?.[1]?.trim();
const named = (xml, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(xml)?.[1];

function files(xml) {
  return [...xml.matchAll(/<enclosure\s[^>]*>/g)].map(([tag]) => ({
    url: named(tag, "url") ?? "",
    length: Number(named(tag, "length")),
    seal: named(tag, "sparkle:edSignature") ?? "",
    from: named(tag, "sparkle:deltaFrom"),
  }));
}

function readItem(xml) {
  const all = files(xml);
  return {
    build: Number(inside(xml, "sparkle:version") ?? Number.NaN),
    version: inside(xml, "sparkle:shortVersionString") ?? "",
    isEarly: EARLY.test(xml),
    oldestMac: inside(xml, "sparkle:minimumSystemVersion"),
    chip: inside(xml, "sparkle:hardwareRequirements"),
    whole: all.find(({ from }) => from === undefined),
    changes: all.filter(({ from }) => from !== undefined),
  };
}

export function readFeed(xml) {
  if (!xml.includes(NAMESPACE)) throw new Error("This is not a list of versions.");
  return {
    app: inside(xml.replace(ITEM, ""), "sparkle:bundleIdentifier"),
    isSealed: /<!-- sparkle-signatures:\s*\nedSignature: \S+\s*\nlength: \d+/.test(xml),
    items: [...xml.matchAll(ITEM)].map(([item]) => readItem(item)).sort((a, b) => b.build - a.build),
  };
}

function changeItem(xml, build, change) {
  let isThere = false;
  const next = xml.replace(ITEM, (item) => {
    if (readItem(item).build !== build) return item;
    isThere = true;
    return change(item);
  });
  if (!isThere) throw new Error(`The list has no version with the number ${String(build)}.`);
  return next;
}

export const without = (xml, build) => changeItem(xml, build, () => "");
export const forEverybody = (xml, build) => changeItem(xml, build, (item) => item.replace(EARLY, ""));

export function whatIsWrongWithTheFeed(feed, { app, downloads, sizeOf }) {
  const numbers = feed.items.map(({ build }) => build);
  return [
    ...(feed.app === app ? [] : [`The list is for ${feed.app ?? "no app"}, not for ${app}.`]),
    ...(feed.isSealed ? [] : ["The list has no seal, so every copy of Bluebox would refuse it."]),
    ...(feed.items.length > 0 ? [] : ["The list is empty."]),
    ...(new Set(numbers).size === numbers.length ? [] : ["Two versions have the same number."]),
    ...feed.items.flatMap((item) => {
      const who = `Bluebox ${item.version || "without a version"}`;
      if (!Number.isSafeInteger(item.build) || !/^\d+\.\d+\.\d+$/.test(item.version)) return [`${who} has no usable number.`];
      if (item.whole === undefined) return [`${who} has no download.`];
      return [
        ...(item.chip === "arm64" ? [] : [`${who} does not say that it needs an Apple chip.`]),
        ...(item.oldestMac === undefined ? [`${who} does not say which macOS it needs.`] : []),
        ...[item.whole, ...item.changes].flatMap(({ url, length, seal }) => [
          ...(url.startsWith(downloads) && !url.slice(downloads.length).includes("/") ? [] : [`${who} is not at ${downloads}: ${url}`]),
          ...(/^[A-Za-z0-9+/]{86}==$/.test(seal) ? [] : [`${who} has a file without a seal: ${url}`]),
          ...(sizeOf(decodeURIComponent(url.slice(downloads.length))) === length ? [] : [`${who} has another size on the shelf than in the list: ${url}`]),
        ]),
      ];
    }),
  ];
}

const parts = (version) => version.split(".").map(Number);

function isLater(version, than) {
  const [mine, others] = [parts(version), parts(than)];
  const at = mine.findIndex((part, index) => part !== others[index]);
  return at !== -1 && mine[at] > others[at];
}

export function whyNotNext({ version, build }, published) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return `The version ${version} is not three numbers with points, such as 1.0.0.`;
  const newest = published.reduce((most, one) => Math.max(most, one.build), 0);
  if (!mayGetTheNumber(build, newest)) return `The number ${String(build)} is not above ${String(newest)}, so nobody would get it.`;
  const highest = published.reduce((most, one) => (most === undefined || isLater(one.version, most) ? one.version : most), undefined);
  return highest === undefined || isLater(version, highest) ? undefined : `Bluebox ${highest} was made before. Put a higher version into package.json than ${highest}.`;
}
