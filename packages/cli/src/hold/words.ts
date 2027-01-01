// spec/call/hold.md, "Story: Wait on hold and get through a menu"
import { answerWhetherItIsAnAi } from "../first-words.ts";

export type Speaker = "person" | "recording" | "menu" | "message-box" | "full-box" | "asks-who" | "unclear";

const DIGIT = "(?:zero|one|two|three|four|five|six|seven|eight|nine|star|pound|hash|\\d+)";
const PRESS = `(?:press|dial|push|enter|choose|select|key in)\\b(?: the| number| option| or say)* ${DIGIT}\\b`;
const NOT_AN_ORDER = "(?:you|i|we|they|she|he|did|do|to|can|could|should|must|will|would|ll|and|have)";
const MOST_WORDS_OF_A_HELLO = 5;
const MOST_WORDS_OF_A_SHORT_ANSWER = 5;

const SURELY_A_MENU = [
  new RegExp(`(?<!\\b${NOT_AN_ORDER} )\\b${PRESS}`),
  new RegExp(`${PRESS}.*${PRESS}`),
  /\bfollowed by the (?:pound|hash|star)\b/,
  /\b(?:in a few words|say or press|press or say|using your (?:touch tone |telephone |phone )?keypad|on your (?:telephone |phone )?keypad)\b/,
  /\b(?:virtual|automated) (?:assistant|agent|attendant|system)\b/,
  /\boprima (?:el )?(?:\w+)\b/,
] as const;

const MENU = [
  new RegExp(`\\b${PRESS}`),
  new RegExp(`\\bpress(?:ing)? (?:or say|the) `),
  /\b(?:enter|type in|key in|say) (?:in )?(?:your|the) (?:\S+ ){0,5}(?:number|code|zip|pin|digits|extension|date of birth)\b/,
  /\b(?:you can say|say yes or no|please say)\b/,
  /\bdigital (?:assistant|agent|attendant|system)\b/,
  /\b(?:main menu|following options|menu options)\b/,
] as const;

const ASKS_WHO = [
  /\b(?:say|state|record|give) (?:me |us )?your name and (?:\S+ ){0,2}(?:why|reason|what)\b/,
  /\b(?:call screening|screening service|screening (?:this|your|the) call)\b/,
  /\b(?:prove|confirm|show|verify) (?:to us )?(?:that )?you (?:are|re) (?:not a (?:\S+ )?(?:robot|bot|machine|computer)|(?:a )?(?:human|(?:real |living )?person))\b/,
] as const;

const A_BEEP = /\b(?:after|at|wait for) the (?:tone|beep|signal)\b/;
const ENDS_A_MESSAGE = /\b(?:finished recording|record your message|when you (?:are|re|have) (?:finished|done)\b.*\bhang up)\b/;
const SURELY_A_MESSAGE_BOX = [
  A_BEEP,
  /(?<!\b(?:did you|you can|can you|could you|to) )\bleave (?:us |me )?(?:a|your|the) (?:\S+ ){0,3}(?:message|name and (?:number|phone))\b(?! with\b)/,
  /\breached the (?:voice ?mail|mailbox)\b/,
] as const;
const MESSAGE_BOX = /\b(?:voice ?mail|mailbox)\b/;
const FULL_BOX =
  /\b(?:voice ?mail|mailbox|message box)\b.*\b(?:is (?:currently )?full|(?:cannot|can t|can not|not|unable to) (?:accept|accepting|take|receive)|not (?:yet )?been set up|not (?:yet )?set up|not been initialized|not been activated)\b/;
const OFFERS_A_MESSAGE = /\b(?:like|want|wanna|wish) to leave\b|\btake a message\b/;

const RECORDING = [
  /\byour calls? (?:is|are|will be|has been) (?:very |extremely |being |answered|important|placed)/,
  /\bcall is (?:very |extremely )?important\b/,
  /\bcalls? (?:may|might|will|can) (?:also )?be (?:recorded|monitored)\b/,
  /\b(?:agents?|representatives?|operators?|associates?|advisors?|specialists?|lines|team members?) (?:is|are) (?:all |currently |still |now |presently )*(?:busy|assisting|helping|serving|unavailable|on (?:other|another))/,
  /\bnext (?:available|free)\b/,
  /\b(?:stay|remain) on the line\b/,
  /\bcontinue to hold\b/,
  /\bin the order\b/,
  /\bin (?:the|our|this) queue\b/,
  /\b(?:estimated |approximate |expected |current )(?:wait|waiting|hold)\b/,
  /\bwait(?:ing)? time is\b/,
  /\byou are (?:now |currently )?(?:caller |number |next in)/,
  /\b(?:high|higher|heavy) (?:than (?:normal|usual) )?(?:call )?volumes?\b/,
  /\b(?:visit|go to) (?:us (?:at|on)|our website|w ?w ?w)\b/,
  /\bif this is (?:an? )?(?:\S+ )?emergency\b/,
  /\bnumber you (?:have |ve )?(?:dialed|called|reached|are calling)\b/,
  /\b(?:not in service|cannot be completed)\b/,
  /\bthis is a recording\b/,
  /\b(?:find|visit|reach|follow) us (?:online|on|at)\b/,
  /\b(?:a|the) (?:member of our|customer service|customer care) (?:team|representative|agent)? ?(?:will be|is)\b/,
  /\bwill be with you (?:shortly|soon|as soon)\b/,
  /\bapologi[sz]e for the (?:wait|delay|inconvenience)\b/,
  /\bto (?:speak|talk) (?:to|with) (?:a|an|our) \S+(?: \S+)? (?:please )?(?:hold|stay|wait)\b/,
] as const;

const PERSON = [
  /\bhow (?:can|may|could) (?:i|we) (?:help|assist|direct)\b/,
  /\bwhat can (?:i|we) (?:do|help)\b/,
  /\bwhat (?:do|did|would) you (?:need|want|like)\b/,
  /\b(?:i|we) can (?:take|put|help|check|look)\b/,
  /\bdid you (?:leave|call|get|want)\b/,
  /\b(?:sorry|because) i (?:missed|just|was)\b/,
  /\bmessage with (?:me|us)\b/,
  /\b(?:do|would) you (?:want|like) (?:to|me|a|the)\b/,
  /\bthis is the (?:\S+ )?(?:desk|office|reception|manager|owner|kitchen|bar)\b/,
  /\bwho(?: is| s|s) (?:this|calling|speaking|there)\b/,
  /\bwho am i (?:speaking|talking)\b/,
  /\b(?:may|can|could) i (?:help|have|get|ask|take|put you|call you)\b/,
  /\b(?:anybody|anyone|somebody|someone|you) (?:still )?there\b/,
  /\bcan you hear me\b/,
  /\bwhat(?: is| s|s) (?:your|this|it|the) (?:\S+ )?(?:name|about|regarding|number|problem)\b/,
  /\b(?:can|could|would) you (?:please )?(?:hold|wait|stay|remain|repeat|spell|say|tell|speak|give)\b/,
  /\b(?:one|just a|give me a|just one) (?:moment|second|sec|minute)\b/,
  /\b(?:hold|hang) on\b/,
  /\b(?:bear with me|let me (?:check|see|look|get|ask|find|pull|transfer|put))\b/,
  /\bmy name is\b/,
  /\bspeaking$/,
  /\b(?:this is|it is|it s|you ve got|you are speaking (?:with|to)|you re speaking (?:with|to)) (?!an?\b|the\b|your\b|our\b|not\b|important\b)\p{L}+(?: speaking| here| with| from| at| in|$)/u,
  /\bthis is (?!an?\b|the\b|your\b|our\b|not\b|important\b)\p{L}+ (?:how|what|who)\b/u,
] as const;
const HELLO = /^(?:(?:um|uh|oh|ah|yes|yeah|yep|yup|hello|hi|hey|hiya|good (?:morning|afternoon|evening)|sorry|okay|ok|there) ?)+$/;

const EMERGENCY = /\bif (?:this is|you have|you are having) (?:an? )?(?:\S+ ){0,3}emergency\b.*?\b(?:911|999|112|nine one one|emergency room|now|immediately)\b/g;

const ASKS_TO_WAIT =
  /\b(?:(?:please|you|could|can|kindly) hold\b|(?:hold|hang) on\b|(?:one|just a|give me a|just one) (?:moment|second|sec|minute)\b|bear with me\b|let me (?:check|see|look|get|ask|find|pull|transfer|put)\b|put you on (?:a brief )?hold\b)/;

const PASSED_ON =
  /\b(?:transfer(?:ring)? you|put(?:ting)? you through|connect(?:ing)? you|pass(?:ing)? you (?:on|over)|get (?:my|the|a|our) (?:manager|supervisor|colleague)|put you on hold|place you on hold)\b/;

const WILL_COME_BACK =
  /\b(?:we will|we ll|someone will|somebody will|an? \S+ will|i will|i ll) be (?:right )?(?:with|back)\b|\bwhile (?:we|i) (?:connect|transfer|look|check|put|try|find|get)\b|\bbe right (?:with you|back|there)\b/;

const OFTEN_INVENTED = /^(?:thank you|thank you (?:very|so) much|thanks for watching|thank you for watching|you|bye|bye bye|so|the end|please subscribe|(?:subtitles|captions|transcription|transcribed) by .*)$/;

function plain(words: string): string {
  return words
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function says(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function whoSaid(words: string): Speaker {
  const text = plain(words);
  if (text === "") return "unclear";
  const orders = text.replace(EMERGENCY, " ");
  const isPerson = says(text, PERSON) || answerWhetherItIsAnAi({ callerName: "" }, text) !== "";
  if (says(text, ASKS_WHO)) return "asks-who";
  if (A_BEEP.test(text) || (ENDS_A_MESSAGE.test(text) && !isPerson)) return "message-box";
  if (says(orders, SURELY_A_MENU)) return "menu";
  if (OFFERS_A_MESSAGE.test(text)) return "person";
  if (FULL_BOX.test(text) && !isPerson) return "full-box";
  if (says(text, SURELY_A_MESSAGE_BOX)) return "message-box";
  if (isPerson) return says(text, RECORDING) && !waitsForAnAnswer(words) ? "unclear" : "person";
  if (says(orders, MENU)) return "menu";
  if (MESSAGE_BOX.test(text)) return "message-box";
  if (says(text, RECORDING)) return "recording";
  return HELLO.test(text) && text.split(" ").length <= MOST_WORDS_OF_A_HELLO ? "person" : "unclear";
}

export function waitsForAnAnswer(words: string): boolean {
  const text = plain(words);
  return (HELLO.test(text) && !/ (?:morning|afternoon|evening)$/.test(text)) || words.trim().endsWith("?") || /\b(?:help you|speaking|do for you|calling)$/.test(text);
}

export function isSurelyRecorded(words: string): boolean {
  const text = plain(words);
  if (says(text.replace(EMERGENCY, " "), SURELY_A_MENU) || A_BEEP.test(text)) return true;
  return !words.trim().endsWith("?") && !says(text, PERSON) && RECORDING.filter((pattern) => pattern.test(text)).length >= 2;
}

export function asksToWait(words: string): boolean {
  const text = plain(words);
  return ASKS_TO_WAIT.test(text) || PASSED_ON.test(text);
}

export function namesABeep(words: string): boolean {
  return A_BEEP.test(plain(words));
}

export function onlyAsksToWait(words: string): boolean {
  return (asksToWait(words) || WILL_COME_BACK.test(plain(words))) && !waitsForAnAnswer(words);
}

export function isOnlyAHello(words: string): boolean {
  return HELLO.test(plain(words));
}

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"] as const;

export function isSameLine(some: string, others: string): boolean {
  const [one, two] = [some, others].map((words) => plain(words).replace(/\p{L}+/gu, (word) => (NUMBERS.some((number) => number === word) ? String(NUMBERS.findIndex((number) => number === word)) : word)));
  return one !== "" && one === two;
}

export function isOftenInvented(words: string): boolean {
  return OFTEN_INVENTED.test(plain(words));
}

export function isShort(words: string, most = MOST_WORDS_OF_A_SHORT_ANSWER): boolean {
  return plain(words).split(" ").length <= most;
}

export function passesTheCallOn(words: string): boolean {
  return PASSED_ON.test(plain(words));
}

export function hasWords(words: string): boolean {
  const text = plain(words);
  return /\d/.test(text) || text.replace(/ /g, "").length >= 2;
}
