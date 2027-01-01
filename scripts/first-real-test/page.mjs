import { Buffer } from "node:buffer";
import { PRICES, PRICES_READ_ON } from "./providers.mjs";
import { BEFORE, PRESSED, REAL_CALLS, STOPS, TABLE } from "./plan.mjs";

const STYLE = `:root{color-scheme:light dark;--blue:#0a63ff;--soft:color-mix(in srgb,CanvasText 7%,Canvas);--dim:color-mix(in srgb,CanvasText 62%,Canvas)}
*{box-sizing:border-box}body{font:17px/1.5 -apple-system,system-ui,sans-serif;max-width:46rem;margin:0 auto;padding:3rem 1.25rem 5rem;background:Canvas;color:CanvasText}
h1{font-size:clamp(2.6rem,9vw,4.6rem);line-height:1;letter-spacing:-.03em;margin:.4rem 0 .8rem}h2{font-size:1.45rem;letter-spacing:-.01em;margin:3rem 0 .8rem}h3{margin:1.6rem 0 .3rem;font-size:1.05rem}
p{margin:.5rem 0}.dim{color:var(--dim)}.go{color:#0b8a3e}.not{color:#c93400}@media(prefers-color-scheme:dark){.go{color:#3ddc7f}.not{color:#ff8a5c}}
ul,ol{padding-left:1.3rem;margin:.4rem 0}li{margin:.3rem 0}.box{background:var(--soft);border-radius:1rem;padding:1rem 1.2rem;margin:.8rem 0}
table{border-collapse:collapse;width:100%;font-size:.95rem}td,th{text-align:left;vertical-align:top;padding:.5rem .6rem .5rem 0;border-top:1px solid var(--soft)}td:first-child{white-space:nowrap;width:4.6rem;font-weight:600}
.scroll{overflow-x:auto}audio{width:100%;margin:.3rem 0 .8rem}.talk p{margin:.35rem 0}.talk b{display:inline-block;min-width:5rem}code{font:.9em ui-monospace,monospace;overflow-wrap:anywhere}`;
const STEPS = [
  ["Voice", "The voice"],
  ["Cerebras", "The brain at Cerebras"],
  ["Cloudflare", "The spare brain at Cloudflare"],
  ["Ears", "The ears"],
  ["Call", "One whole call without a phone"],
  ["Money", "The money"],
];

const safe = (text) => String(text).replace(/[&<>"']/g, (sign) => `&#${String(sign.charCodeAt(0))};`);
const list = (items, kind = "ul") => `<${kind}>${items.map((item) => `<li>${safe(item)}</li>`).join("")}</${kind}>`;
const player = (file) => `<audio controls preload="none" src="data:audio/wav;base64,${Buffer.from(file).toString("base64")}"></audio>`;
const cents = (micros) => `${(micros / 10_000).toFixed(2)} cents`;

export function verdictOf(result) {
  const wrong = result.checks.filter(({ counts, isRight }) => counts && !isRight);
  const reasons = [
    ...(result.stopped === "" ? [] : [result.stopped]),
    ...wrong.map(({ step, what, value, wanted }) => `${step}. ${what}: ${value}. It should be: ${wanted}.`),
    ...(result.stopped === "" && result.person === false ? ["You read and heard the call and did not like it."] : []),
    ...(result.stopped === "" && result.person === undefined ? ["Nobody has listened to the call yet."] : []),
    ...result.calls.flatMap(({ title, answers }) => answers.filter(({ isRight }) => !isRight).map(({ question }) => `${title}. You said no to: ${question}`)),
  ];
  const isGo = reasons.length === 0;
  const isCalled = result.calls.length > 0;
  return {
    isGo,
    reasons,
    word: isGo ? "Go" : "Not yet",
    line: isGo
      ? isCalled
        ? "The real call worked. Next: put it online, still closed for everybody (docs/HOSTING_AND_TIERS.md, part 5)."
        : "Voice, brain and ears work, and a call earns money. Next: the first real call, to your own second phone."
      : isCalled
        ? "The real call is not right yet. Do not put it online for others."
        : "Do not call anybody and do not open yet.",
  };
}

function numbers(result) {
  return STEPS.flatMap(([step, name]) => {
    const rows = result.checks.filter((one) => one.step === step);
    if (rows.length === 0) return [];
    const left = rows.some(({ counts }) => !counts) ? `<p class="dim">These numbers do not count, because Bluebox uses the other brain.</p>` : "";
    return [
      `<h3>${safe(name)}</h3>${left}<div class="scroll"><table>${rows
        .map(({ what, value, wanted, isRight }) => `<tr><td class="${isRight ? "go" : "not"}">${isRight ? "Right" : "Not yet"}</td><td>${safe(what)}<br><b>${safe(value)}</b>${isRight ? "" : `<br><span class="dim">It should be: ${safe(wanted)}</span>`}</td></tr>`)
        .join("")}</table></div>`,
    ];
  }).join("");
}

function money({ money: seen }) {
  if (seen === undefined) return "";
  const rows = [
    ["This call", `${String(Math.round(seen.seconds))} seconds`, cents(seen.cost), cents(seen.price)],
    ["One minute like this", "60 seconds", cents(seen.costAMinute), cents(seen.priceAMinute)],
  ];
  return `<h2>What a call costs</h2><div class="scroll"><table><tr><th></th><th>Length</th><th>It costs us</th><th>We take</th></tr>${rows.map((row) => `<tr>${row.map((cell) => `<td>${safe(cell)}</td>`).join("")}</tr>`).join("")}</table></div>
<p class="dim">${safe(`${seen.used.letters} letters spoken, ${seen.used.heardSeconds} started seconds heard, ${seen.used.askedTokens} tokens read and ${seen.used.answeredTokens} written by the brain. Fixed lines like the goodbye cost ${cents(seen.once)} once for each voice. Counted with the prices read on ${PRICES_READ_ON}: ${PRICES.letter} dollars for a million letters (the price after the plan is used up), ${PRICES.askedToken} and ${PRICES.answeredToken} dollars for a million tokens, ${Object.values(PRICES.earsMinute).map((micros) => (micros / 10_000).toFixed(2)).join(" and ")} cents for a minute of listening, which is asked twice. Fixed monthly bills, card fees and tax are not in it.`)}</p>`;
}

function realCalls(result) {
  const made = result.calls.map(({ title, answers }) => `<h3>${safe(title)}</h3>${list(answers.map(({ question, isRight }) => `${isRight ? "Yes" : "No"}: ${question}`))}`).join("");
  return `${made === "" ? "" : `<h2>The real calls you made</h2>${made}`}
<h2>The first real call</h2>
<p>It rings only a phone of your own. At the end of this script type yes, and it leads you through. The keys stay in that window, nothing goes online for it.</p>
<h3>Before</h3>${list(BEFORE)}
<h3>What you press</h3>${list(PRESSED, "ol")}
<div class="box"><b>How to stop it</b>${list(STOPS)}</div>
<p>Its task in every call: “${safe(TABLE)}” You play the restaurant.</p>
${REAL_CALLS.map(({ title, needsHolding, does, hears }) => `<h3>${safe(title)}</h3>${needsHolding && !result.canHold ? `<p class="not">Not possible yet: waiting on hold and pressing keys are written, but not connected to a call in this copy.</p>` : ""}<p>You:</p>${list(does, "ol")}<p>It is right when you can say yes to all of these:</p>${list(hears)}`).join("")}
<p class="dim">No page and no film may promise holding, menus or messages before calls 2, 3 and 4 were right once.</p>`;
}

export function pageOf(result) {
  const { isGo, word, line, reasons } = verdictOf(result);
  const heard = result.heard.map(({ says, heard: got, isRight, isBadLine }) => `<tr><td class="${isRight ? "go" : "not"}">${isRight ? "Right" : "Differs"}</td><td>${safe(says)}${isBadLine ? ` <span class="dim">(quiet, with noise)</span>` : ""}${isRight ? "" : `<br><span class="dim">Heard: ${safe(got)}</span>`}</td></tr>`).join("");
  const talk = result.talk.map(({ who, words, gapMs }) => `<p><b>${safe(who)}</b> ${safe(words)}${gapMs === undefined ? "" : ` <span class="dim">after ${safe(Math.round(gapMs))} ms</span>`}</p>`).join("");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${safe(word)}: the first test of Bluebox with real keys</title><style>${STYLE}</style>
<p class="dim">${safe(result.isPretend ? "PRETEND. Nothing here is real. This was a try with pretend services." : "Bluebox with real keys, the first test")} &middot; ${safe(new Date(result.startedAt).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" }))}</p>
<h1 class="${isGo ? "go" : "not"}">${safe(word)}.</h1><p>${safe(line)}</p>
${reasons.length === 0 ? "" : `<div class="box"><b>Why not yet</b>${list(reasons)}</div>`}
${result.leftBehind === undefined ? "" : `<div class="box"><b>Delete this by hand at Cartesia, under Voices:</b> ${safe(result.leftBehind)}</div>`}
${result.checks.length === 0 ? "" : `<h2>The numbers</h2>${numbers(result)}`}
${money(result)}
${result.call === undefined ? "" : `<h2>Listen to the call</h2>${player(result.call)}<div class="box talk">${talk}</div>`}
${result.sounds.length === 0 ? "" : `<h2>Listen to the voices</h2>${result.sounds.map(({ name, text, file }) => `<h3>${safe(name)}</h3><p class="dim">${safe(text)}</p>${player(file)}`).join("")}`}
${heard === "" ? "" : `<h2>What the ears heard</h2><div class="scroll"><table>${heard}</table></div>`}
${result.notes.length === 0 ? "" : `<h2>Also good to know</h2>${list(result.notes)}`}
${realCalls(result)}
<h2>What this page does not know</h2>${list([
    "The times are from this Mac, through its internet and its VPN. Online the service sits at Cloudflare, so they will differ. Look once more after publishing.",
    "The telephone sound in step 3 and 4 is made from our film voices, with the same squeezing that phone lines use. It is no recording of a real call.",
    "The limits for right and not yet are ours, no law and no promise of the services.",
    "No key and no phone number is on this page.",
  ])}
</html>`;
}
