import { isOneLetterOff, tokensOf } from "./words.ts";

export type Help = "Emergency" | "Crisis";

const HELPERS =
  /\b(?:police|policem[ae]n|policewom[ae]n|cops?|sheriffs?|highway patrol|state patrol|(?:state )?troopers?|coast guard|ambulances?|paramedics?|firem[ae]n|firefighters?|fire (?:departments?|dept|stations?|brigade|fighters?|trucks?|rescue)|emergency (?:rooms?|departments?|dept|services?|numbers?|dispatch|lines?|hotlines?|help|contacts?|medical (?:services?|technicians?|help))|(?:medical|fire|police) emergency|public safety|poison (?:control|help|centers?|hotlines?|lines?)|policia|bomberos?|ambulancias?|emergencias?)\b/;
const CRISIS =
  /\b(?:suicid\w*|crisis (?:lines?|hotlines?|centers?|intervention|texts?|stabilization|units?|support|help|services?|teams?|response|counseling|counselors?)|(?:mental health|rape|family) crisis|(?:rape|domestic violence|sexual assault|child abuse|abuse) (?:hotlines?|helplines?|lines?|help)|(?:kill|hurt|harm|cut|cutting|killing|hurting|harming) my ?self|end(?:ing)? my (?:own )?life|(?:want|wanna|going|ready) (?:to )?die|dont want to (?:live|be alive)|self harm)\b/;
const IN_DANGER =
  /\b(?:(?:having|has|had) an? (?:heart attack|stroke|seizure)|(?:cant|cannot|can not|not|isnt|stopped) breath\w*|overdos\w+|(?:house|home|kitchen|apartment|car) is on fire|is (?:unconscious|dying|bleeding)|(?:been|got) (?:shot|stabbed|robbed))\b/;
const ALONE = /^(?:911|er|e r|ems|emt|emergency|emergencies|fire|help|sos)$/;
const NINE_ONE_ONE = /^(?:9[1il]{2}|9+1{2,}|99+1+)$/;
const DIGITS: Readonly<Record<string, string>> = { nine: "9", one: "1", eleven: "11", eight: "8", nueve: "9", uno: "1", once: "11" };
const NOTHING_MORE: ReadonlySet<string> = new Set(
  "a an the my me i we you us our it is to of for on in at near by nearest closest here now right please pls plz call calling dial phone ring text get need want find send number operator operators dispatch dispatcher line hello hey quick quickly fast asap today tonight can could someone somebody".split(
    " ",
  ),
);
const LONG_ENOUGH = 5;
const URGENT = ["police", "sheriff", "ambulance", "emergency", "paramedic", "firefighter", "suicide"];
const OTHER_WORDS: ReadonlySet<string> = new Set(["policy", "emergence", "emergent"]);

/** @throws {never} */
function rightlyWritten(word: string): string {
  if (word.length < LONG_ENOUGH || OTHER_WORDS.has(word)) return word;
  return URGENT.find((right) => word !== `${right}s` && isOneLetterOff(word, right)) ?? word;
}

/** @throws {never} */
function digitsJoined(words: readonly string[]): readonly string[] {
  const joined: string[] = [];
  let run = "";
  const close = () => {
    if (run !== "") joined.push(NINE_ONE_ONE.test(run) ? "911" : run);
    run = "";
  };
  for (const word of words) {
    const digits = word.replace(/^(?:nine|one|eleven|eight|nueve|uno|once)+$/, (all) => all.replace(/nine|one|eleven|eight|nueve|uno|once/g, (each) => DIGITS[each] ?? each));
    if (/^\d$|^11$|^9\d$|^88$/.test(digits)) run += digits;
    else {
      close();
      joined.push(NINE_ONE_ONE.test(digits) ? "911" : digits);
    }
  }
  close();
  return joined;
}

// spec/cloud/find.md, "Story: Find a business's number / Only ordinary American numbers are offered, never emergency, premium-rate or foreign ones"
/** @throws {never} */
export function isForEmergencies(text: string): boolean {
  const words = tokensOf(text).join(" ");
  return HELPERS.test(words) || CRISIS.test(words);
}

// spec/cloud/find.md, "Story: Find a business's number / Who looks for help in an emergency is told at once to call 911, however it is written"
/** @throws {never} */
export function helpNeeded(text: string): Help | undefined {
  const words = digitsJoined(tokensOf(text)).map(rightlyWritten);
  const said = words.join(" ");
  const rest = new Set(words.filter((word) => !NOTHING_MORE.has(word) && word !== "1"));
  const only = [...rest].join(" ");
  if (CRISIS.test(said) || only === "988") return "Crisis";
  if (HELPERS.test(said) || IN_DANGER.test(said) || ALONE.test(only)) return "Emergency";
  return rest.has("911") && [...rest].every((word) => ALONE.test(word)) ? "Emergency" : undefined;
}

/** @throws {never} */
export function says911(text: string): boolean {
  return digitsJoined(tokensOf(text)).includes("911");
}

/** @throws {never} */
export function maybeUrgent(text: string): boolean {
  return says911(text) || tokensOf(text).some((word) => rightlyWritten(word) === "emergency");
}
