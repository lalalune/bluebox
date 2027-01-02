import { Call, Policy, aiSentence, cleanCallerName, formatPhoneDisplay, kindOfNumber, normalizePhoneNumber, timeThere, type ConsoleSnapshot, type ErrandPlace, type ErrandView, type FreeCallNote, type FreeCallView, type SavedErrand, type WishView } from "@bluebox/core";
import { LIVE_SNAPSHOT } from "./live-snapshot.ts";
import { NOBODY_HOME, firstWords, hasNoNumberYet, isAnyOfASort, lookUp, talkAbout, taskOf, whyNot, type Line, type Talk } from "./pretend-town.ts";
import { testRecording } from "./stand-in.ts";

type Row = Call.CallSession & { readonly task: string; readonly startedAt: number };
type Fields = Readonly<Record<string, unknown>>;
type Said = { readonly speaker: Call.TurnSpeaker; readonly text: string; readonly at: number };
type Place = Pick<ErrandPlace, "name" | "number"> & { readonly street: string | null };
type Outcome = Pick<ErrandView, "ending" | "answer" | "proof">;
type Asked = { readonly who: string; readonly what: string };

export const GOOD_KEY = "bbx_key_stand_in_9f27";
export const READ_ALOUD = "My name is my own, this is my voice, and I agree that Bluebox makes a copy of it. My words are apple, river, garden.";
export const READ_AFTER = "The kettle sang on the stove while the lantern burned low.\n\nA pancake is a fine thing on a slow morning by the river.";
export const SKYLAR = "ready_skylar";
export const DANIEL = "ready_daniel";
export const OWN_VOICE = "voice_me";
export const NOT_HEARD = "We could not hear the sentence. Read it again, a little slower.";
export const NO_YES = "No voice was made. Stop was pressed.";

type VoiceKept = { readonly voiceId: string; readonly name: string; readonly line: string; readonly kind: "ready" | "own" };
const OWN_LINE = "Your own voice";
export const ROSE = "Rose";
export const MOM = "+14155550123";
export const DENTIST = "+14155550188";
export const TABLE: Outcome = { ending: "GotIt", answer: "Friday, January 1, at 7:30, table for 4. It is under Rose.", proof: "Okay, see you Friday." };
export const SAYS_FIRST = aiSentence(ROSE);
const STARTED = "CallLive";
const NO_OUTCOME: Outcome = { ending: null, answer: null, proof: null };
const TYPED = /\+?\(?\d[\d\s().-]{6,}\d/;
const TABLE_TALK: readonly Line[] = [
  ["TurnAgent", `${SAYS_FIRST} Do you have a table for 4 on Friday at 7?`],
  ["TurnCaller", "7 is full. I have 7:30, next to the piano."],
  ["TurnAgent", "7:30 is good. So Friday at 7:30, for Rose. Right?"],
  ["TurnCaller", "Okay, see you Friday. Nobody plays the piano, don't worry."],
];

function text(fields: Fields, name: string): string {
  const value = fields[name];
  return typeof value === "string" ? value : "";
}

function fieldsOf(value: unknown): Fields {
  return typeof value === "object" && value !== null ? (value as Fields) : {};
}

function refuse(status: number, error: string, message = ""): Response {
  return Response.json({ ok: false, error, message }, { status });
}

export class HomeStandIn {
  readonly seen: string[] = [];
  readonly asked: { readonly action: string; readonly payload: Fields }[] = [];
  running = true;
  locked = false;
  playsAlong = false;
  key: string | null = null;
  voice: string | null = "My voice";
  left = 9_000_000;
  problem: string | null = null;
  free: FreeCallNote | null = null;
  freeCall: FreeCallView | null = null;
  mayHangUp = false;
  mayHearAndSpeak = false;
  isWhole = true;
  isTooOld = false;
  notes: Readonly<Record<string, Outcome>> = {};
  writing = "";
  lines: Readonly<Record<string, string>> = {};
  hangUpWorks = true;
  cameOutBeforeHangingUp: Outcome = NO_OUTCOME;
  goWaits: Promise<void> | undefined;
  #stops = 0;
  iPhoneNear = true;
  refusesToGo = "";
  wishFails = "";
  timeNow = Date.UTC(2026, 11, 31, 18);
  isOldWish = false;
  callerName = ROSE;
  isSigningIn = false;
  iphoneIsReady = false;
  personSays: () => boolean | Promise<boolean> = () => true;
  voices: readonly VoiceKept[] = [
    { voiceId: SKYLAR, name: "Skylar", line: "Warm and friendly, an American woman", kind: "ready" },
    { voiceId: DANIEL, name: "Daniel", line: "Calm and steady, an American man", kind: "ready" },
    { voiceId: OWN_VOICE, name: "Me", line: OWN_LINE, kind: "own" },
  ];
  pickedVoice = OWN_VOICE;
  ownVoicesAllowed = 3;
  hearsTheSentence = true;
  readonly recordings: { readonly sentenceId: string; readonly name: string; readonly replaces: string; readonly seconds: number }[] = [];
  #sentence = "";
  #sentences = 0;
  names: Readonly<Record<string, string>> = {};
  policy: Policy.PolicyState = Policy.initial;
  calls: readonly Row[] = [];
  errands: readonly ErrandView[] = [];
  saved: readonly SavedErrand[] = [];
  said: Readonly<Record<string, readonly Said[]>> = {};
  ends: Readonly<Record<string, string>> = {};
  #wish: { readonly asked: Asked; readonly view: WishView; readonly wishId: string; readonly hasAsked: boolean; readonly places: readonly Place[] } | undefined;
  #script: Talk | undefined;
  #turn = 0;
  #count = 0;
  #waited = 0;
  #looks = 0;
  #keyLooks = 0;

  ready(): this {
    this.key = GOOD_KEY;
    this.mayHangUp = true;
    this.mayHearAndSpeak = true;
    this.iphoneIsReady = true;
    this.policy = { ...this.policy, addressBook: [MOM] };
    this.names = { [MOM]: "Mom" };
    return this;
  }

  #change(id: string, some: Partial<Row>): void {
    this.calls = this.calls.map((row) => (row.callId === id ? { ...row, ...some } : row));
  }

  live(): Row | undefined {
    return this.calls.find(({ status }) => status === STARTED);
  }

  say(speaker: Call.TurnSpeaker, words: string): void {
    const id = this.live()?.callId ?? "";
    const before = this.said[id] ?? [];
    this.said = { ...this.said, [id]: [...before, { speaker, text: words, at: Date.now() }] };
    this.#change(id, { turnCount: before.length + 1 });
  }

  end(how: string, note: Outcome = NO_OUTCOME, id = this.live()?.callId ?? ""): void {
    this.ends = { ...this.ends, [id]: how };
    this.notes = { ...this.notes, [id]: note };
    this.#change(id, { status: how === "YouHungUp" ? "CallKilled" : how === "NoPhone" || how === "Failed" ? "CallFailed" : "CallCompleted", needsHangup: false });
    this.errands = this.errands.map((errand) => {
      if (!errand.places.some(({ callId }) => callId === id)) return errand;
      const isOver = how === "YouHungUp" || how === "NoPhone" || (note.ending === "GotIt" && !this.#goes.asksAll);
      const places = errand.places.map((place): ErrandPlace => {
        if (place.callId === id) return { ...place, state: "done", ending: note.ending, answer: note.answer };
        return isOver && place.state === "waiting" ? { ...place, state: "skipped" } : place;
      });
      const isLast = places.every(({ state }) => state !== "waiting");
      const name = places.find((place) => place.callId === id)?.name ?? "";
      const cheapest = this.#goes.asksAll ? places.filter(({ ending }) => ending === "GotIt").sort((a, b) => Number(/\$(\d+)/.exec(a.answer ?? "")?.[1]) - Number(/\$(\d+)/.exec(b.answer ?? "")?.[1]))[0] : undefined;
      const proof = this.notes[cheapest?.callId ?? ""]?.proof ?? note.proof;
      const best = places.length > 1 && note.ending === "GotIt" ? { ...note, answer: `${name}: ${note.answer ?? ""}` } : note;
      const one = cheapest === undefined ? best : ({ ending: "GotIt", answer: `The cheapest is ${cheapest.name}: ${cheapest.answer ?? ""}`, proof } as const);
      return { ...errand, places, ...(isLast ? { ...one, free: this.free } : {}) };
    });
  }

  callNext(): void {
    this.errands = this.errands.map((errand) => {
      const next = errand.places.find(({ state }) => state === "waiting");
      if (next === undefined || this.live() !== undefined) return errand;
      const { callId } = this.#newCall(next.number, errand.task, STARTED);
      return { ...errand, places: errand.places.map((place) => (place === next ? { ...place, state: "calling", callId } : place)) };
    });
  }

  #newCall(number: string, task: string, status: Row["status"], startedAt = Date.now()): Row {
    this.#count += 1;
    const row: Row = { ...Call.emptyCall, callId: `call-${String(this.#count)}`, destination: number, mode: "MacContinuity", status, needsHangup: status === STARTED, task, startedAt };
    this.calls = [...this.calls, row];
    return row;
  }

  startCall(number: string, task = ""): Row {
    return this.#newCall(number, task, STARTED);
  }

  hadCall(places: readonly Place[], task: string, how: string, note: Outcome, hoursAgo: number, talk: readonly Line[] = TABLE_TALK): void {
    const startedAt = Date.now() - hoursAgo * 3_600_000;
    const last = places.length - 1;
    const called = places.map((place, index) => {
      const { callId } = this.#newCall(place.number, task, STARTED, startedAt);
      if (index === last && how !== "NoAnswer") this.said = { ...this.said, [callId]: talk.map(([speaker, words], at) => ({ speaker, text: words, at: startedAt + at * 31_000 })) };
      const own = index === last ? note : ({ ending: "NobodyPickedUp", answer: "Nobody picked up.", proof: null } as const);
      this.end(index === last ? how : "NoAnswer", own, callId);
      return { name: place.name, number: place.number, state: "done" as const, callId, ending: own.ending, answer: own.answer };
    });
    this.#count += 1;
    this.errands = [{ errandId: `errand-${String(this.#count)}`, startedAt, task, places: called, ...note, isWritingAnswer: false, startedBy: null, free: this.free }, ...this.errands];
  }

  #playAlong(): void {
    const call = this.live();
    if (!this.playsAlong) return;
    this.#waited += 1;
    if (call === undefined) {
      if (this.writing === "" && this.#waited >= 2 && this.errands.some(({ places }) => places.some(({ state }) => state === "waiting"))) this.#dialNext();
      return;
    }
    if (this.ends[call.callId] !== undefined || this.#waited < 4) return;
    const talk = this.#script ?? NOBODY_HOME;
    const next = talk.lines[(this.said[call.callId] ?? []).length];
    if (next !== undefined) {
      this.say(...next);
      this.#waited = 2;
      return;
    }
    if (talk.lines.length === 0 && this.#waited < 7) return;
    this.end(talk.lines.length === 0 ? "NoAnswer" : "TheyHungUp", talk.lines.length === 0 ? talk : NO_OUTCOME, call.callId);
    this.writing = talk.lines.length === 0 ? "" : call.callId;
    this.#waited = 0;
  }

  #dialNext(): void {
    this.callNext();
    this.#waited = 0;
    const [errand] = this.errands;
    const at = errand?.places.findIndex(({ state }) => state === "calling") ?? 0;
    const isOneOfMany = (errand?.places.length ?? 1) > 1;
    const { what, says } = this.#goes;
    this.#script = isOneOfMany && at === 0 ? NOBODY_HOME : talkAbout(says, what, isOneOfMany ? at + 1 : this.#turn);
  }

  #goes = { what: "", says: "", asksAll: false };

  #writeDown(): void {
    if (!this.playsAlong || this.writing === "") return;
    this.#waited += 1;
    if (this.#waited < 4) return;
    const { ending, answer, proof } = this.#script ?? NOBODY_HOME;
    const id = this.writing;
    this.writing = "";
    const [errand] = this.errands;
    const isLeft = errand?.places.some(({ state }) => state === "waiting") === true && (ending !== "GotIt" || this.#goes.asksAll);
    this.end("TheyHungUp", { ending, answer, proof }, id);
    if (isLeft) this.#waited = 0;
  }

  #whatCameOut(callId: string): Outcome {
    const [script, said] = [this.#script, this.said[callId] ?? []];
    if (!this.playsAlong || script === undefined || script.lines.length === 0) return this.cameOutBeforeHangingUp;
    return said.length >= script.lines.length ? script : said.length > 2 ? { ending: "NobodyCouldSay", answer: "It is not clear what came out.", proof: null } : NO_OUTCOME;
  }

  #stopBetweenCalls(callId: string): boolean {
    const errand = this.errands.find(({ places }) => places.some((place) => place.callId === callId && place.state === "done"));
    if (errand === undefined || !errand.places.some(({ state }) => state === "waiting")) return false;
    this.errands = this.errands.map((each) =>
      each === errand ? { ...each, places: each.places.map((place) => (place.state === "waiting" ? { ...place, state: "skipped" } : place)), ending: "NobodyCouldSay", answer: "You hung up." } : each,
    );
    this.writing = "";
    return true;
  }

  startWish(places: readonly Place[], task: string): string {
    this.#count += 1;
    const errandId = `errand-${String(this.#count)}`;
    const waiting = places.map(({ name, number }): ErrandPlace => ({ name, number, state: "waiting", callId: null, ending: null, answer: null }));
    this.errands = [{ errandId, startedAt: Date.now(), task, places: waiting, ...NO_OUTCOME, isWritingAnswer: false, startedBy: null, free: null }, ...this.errands];
    return errandId;
  }

  #save(places: readonly Place[]): void {
    const fresh = places.filter(({ number }) => !this.policy.addressBook.includes(number));
    this.policy = { ...this.policy, addressBook: [...this.policy.addressBook, ...fresh.map(({ number }) => number)] };
    this.names = { ...this.names, ...Object.fromEntries(fresh.filter(({ name, number }) => name !== formatPhoneDisplay(number)).map(({ name, number }) => [number, name])) };
  }

  #show(asked: Asked, view: WishView, hasAsked: boolean, places: readonly Place[] = []): Response {
    this.#count += 1;
    const wishId = `wish-${String(this.#count)}`;
    this.#wish = { asked, view, wishId, hasAsked, places };
    return Response.json(view.state === "no" ? view : { ...view, wishId });
  }

  #ready(asked: Asked, places: readonly Place[], hasAsked: boolean): Response {
    if (this.callerName === "") return this.#show(asked, { state: "ask", wishId: "", question: "What is your first name? They will hear it.", kind: "name", lookUp: null }, true, places);
    const mayTell = asked.what.match(/\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,}\b/g) ?? [];
    const says = firstWords(this.callerName, asked.what);
    const there = timeThere(places, this.timeNow);
    return this.#show(asked, { state: "ready", wishId: "", places, task: taskOf(asked.what), says, mayTell, calledFor: this.callerName, asksAll: /cheap|best/i.test(`${asked.who} ${asked.what}`), there: there.words || null, secondsToStop: Policy.secondsToStop(there.isNight) }, hasAsked);
  }

  #read(asked: Asked, hasAsked = false): Response {
    const who = asked.who === "" || asked.what !== "" ? asked.who : (/^(?:yo )?(?:ask|call|find me) (.+)$/i.exec(asked.who)?.[1] ?? asked.who);
    const what = asked.what === "" && who !== asked.who ? asked.who : asked.what;
    const no = whyNot(`${who} ${what}`) ?? (kindOfNumber(who) === "ExtraCostNumber" ? ({ state: "no", reason: "Calls to this number cost extra. Bluebox does not call it.", instead: null } as const) : undefined);
    if (no !== undefined) return this.#show(asked, no, hasAsked);
    const { problem } = this.#account();
    if (this.key === null || typeof problem === "string") return refuse(409, this.key === null ? "NO_KEY" : String(problem));
    if (what === "") return this.#show(asked, { state: "ask", wishId: "", question: "What should Bluebox ask them?", kind: "text", lookUp: null }, true);
    const [known] = Object.entries(this.names).filter(([, name]) => name.toLowerCase() === who.toLowerCase());
    const typed = TYPED.exec(who)?.[0] ?? "";
    const number = known?.[0] ?? normalizePhoneNumber(typed || who);
    const wish = { who, what };
    if (number !== undefined) return this.#ready(wish, [{ name: this.names[number] ?? (who.replace(typed, "").replace(/[\s,]+$/, "") || formatPhoneDisplay(number)), number, street: null }], hasAsked);
    const found = lookUp(who === "" ? what : who);
    if (found.length === 1 || isAnyOfASort(who === "" ? what : who)) return this.#ready(wish, found, hasAsked);
    if (found.length > 0) return this.#show(wish, { state: "choose", wishId: "", found }, hasAsked);
    if (hasAsked) return this.#show(wish, { state: "no", reason: `Bluebox did not find a phone number for ${who}.`, instead: "Write the phone number, then it can call." }, true);
    const isPerson = /^my /i.test(who);
    const question = who === "" ? "Who should Bluebox call? Write the name or the phone number." : isPerson ? `What is the phone number of ${who.replace(/^my/i, "your")}?` : `Bluebox did not find ${who}. What is the phone number?`;
    return this.#show(wish, { state: "ask", wishId: "", question, kind: who === "" ? "text" : "number", lookUp: who === "" || isPerson ? null : who }, true);
  }

  #answerWish(body: Fields): Response {
    if (this.wishFails !== "") return refuse(this.wishFails === "no_answer" ? 502 : 409, this.wishFails);
    if (typeof body.wishId !== "string") return this.#read({ who: text(body, "who"), what: text(body, "what") });
    const before = this.#wish;
    if (before === undefined || before.wishId !== body.wishId) return refuse(409, "wish_changed");
    const { asked, view } = before;
    if (view.state === "choose" && Array.isArray(body.pick)) return this.#ready(asked, view.found.filter((_, index) => (body.pick as unknown[]).includes(index)), before.hasAsked);
    const answer = text(body, "answer");
    if (view.state === "ask" && view.question.startsWith("What should")) return this.#read({ who: asked.who, what: answer }, true);
    if (view.state === "ask" && before.places.length > 0) {
      this.callerName = cleanCallerName(answer);
      return this.#ready(asked, before.places, true);
    }
    if (view.state === "ask" && view.kind === "number" && !hasNoNumberYet(answer)) {
      const number = normalizePhoneNumber(answer) ?? "";
      return this.#ready(asked, [{ name: asked.who, number, street: null }], true);
    }
    return this.#read({ who: answer, what: asked.what }, true);
  }

  async #go(wishId: string): Promise<Response> {
    const wish = this.#wish;
    if (this.isOldWish || wish?.wishId !== wishId || wish.view.state !== "ready") {
      this.isOldWish = false;
      return refuse(409, "wish_changed");
    }
    if (this.policy.asksFirst && !(await this.personSays())) return refuse(409, "person_required");
    const { places, task, says, asksAll } = wish.view;
    const stops = this.#stops;
    await this.goWaits;
    if (stops !== this.#stops) return refuse(409, "stopped");
    this.#wish = undefined;
    this.#save(places);
    if (!this.iPhoneNear || this.refusesToGo !== "") return refuse(409, this.refusesToGo || "no_phone");
    this.#goes = { what: wish.asked.what, says, asksAll };
    const errandId = this.startWish(places, task);
    if (this.playsAlong) this.#dialNext();
    else this.callNext();
    this.#turn += 1;
    return Response.json({ errandId });
  }

  #answerSaved(method: string, body: Fields): Response {
    if (method === "POST") {
      this.#count += 1;
      this.saved = [{ savedId: `saved-${String(this.#count)}`, name: text(body, "name"), who: text(body, "who"), what: text(body, "what") }, ...this.saved];
    }
    if (method === "DELETE") this.saved = this.saved.filter(({ savedId }) => savedId !== body.savedId);
    return Response.json({ saved: this.saved });
  }

  snapshot(): Omit<ConsoleSnapshot, "metadata"> & { readonly metadata: Fields } {
    this.#playAlong();
    this.#writeDown();
    return {
      ...LIVE_SNAPSHOT,
      policy: this.policy,
      call: { ...Call.initial, calls: this.calls.map(({ task: _, startedAt: _at, ...row }) => row) },
      metadata: {
        ...LIVE_SNAPSHOT.metadata,
        names: this.names,
        callEnds: this.ends,
        callLines: this.lines,
        callerName: this.callerName,
        iphoneIsReady: this.iphoneIsReady,
        callNotes: Object.fromEntries(this.calls.map(({ callId, task, startedAt }) => [callId, { startedAt, task, ...(this.notes[callId] ?? NO_OUTCOME), isWritingAnswer: this.writing === callId }])),
        errands: this.errands.map((errand) => ({ ...errand, isWritingAnswer: this.writing !== "" && errand.places.some(({ callId }) => callId === this.writing) })),
        preparedCalls: Object.fromEntries(this.calls.filter(({ status }) => status === "CallPrepared").map(({ callId, task }) => [callId, { task, command: "" }])),
        transcripts: Object.fromEntries(
          Object.entries(this.said).map(([callId, turns]) => [
            callId,
            turns.map(({ speaker, text: words, at }, index) => ({ turnId: `turn-${String(index)}`, callId, speaker, text: words, timestamp: new Date(at).toISOString() })),
          ]),
        ),
      },
    };
  }

  #voicesView(): Response {
    if (this.key !== GOOD_KEY) return refuse(409, "NO_KEY", "Connect this Mac with your account first.");
    const own = this.voices.filter(({ kind }) => kind === "own");
    const speaks = this.voices.find(({ voiceId }) => voiceId === this.pickedVoice) ?? own.at(-1) ?? this.voices[0];
    const isFull = own.length >= this.ownVoicesAllowed;
    return Response.json({
      voices: this.voices.map((voice) => ({ ...voice, isChosen: voice === speaks })),
      ownAllowed: this.ownVoicesAllowed,
      ownUsed: own.length,
      whyNoOwn: isFull ? `You have room for ${String(this.ownVoicesAllowed)} voices of your own. Record one again or delete one.` : null,
    });
  }

  async #answerVoices(name: string, body: Fields): Promise<Response | undefined> {
    const voiceId = name.startsWith("DELETE /api/console/voices/") ? decodeURIComponent(name.slice("DELETE /api/console/voices/".length)) : text(body, "voiceId");
    const voice = this.voices.find((each) => each.voiceId === voiceId);
    const gone = () => refuse(404, "not_found", "This voice is not there any more.");
    const stays = () => refuse(409, "not_yours", "This voice belongs to Bluebox and stays as it is. You can pick another one.");
    switch (name.startsWith("DELETE /api/console/voices/") ? "DELETE" : name) {
      case "GET /api/console/voices":
        return this.#voicesView();
      case "POST /api/console/voices/sentence":
        if (this.key !== GOOD_KEY) return refuse(409, "NO_KEY", "Connect this Mac with your account first.");
        this.#sentences += 1;
        this.#sentence = `sen_${String(this.#sentences)}`;
        return Response.json({ sentenceId: this.#sentence, words: READ_ALOUD, page: READ_AFTER });
      case "POST /api/console/voices/try": {
        if (voice === undefined) return gone();
        const sound = new Uint8Array(await testRecording(1).arrayBuffer());
        return Response.json({ said: `Hi, this is ${voice.name}.`, sound: btoa(Array.from(sound, (byte) => String.fromCharCode(byte)).join("")) });
      }
      case "POST /api/console/voices/choose":
        if (voice === undefined) return gone();
        this.pickedVoice = voiceId;
        return this.#voicesView();
      case "POST /api/console/voices/rename":
        if (voice === undefined) return gone();
        if (voice.kind === "ready") return stays();
        this.voices = this.voices.map((each) => (each === voice ? { ...each, name: text(body, "name").trim() } : each));
        return this.#voicesView();
      case "DELETE":
        if (voice === undefined) return gone();
        if (voice.kind === "ready") return stays();
        this.voices = this.voices.filter((each) => each !== voice);
        return this.#voicesView();
      case "POST /api/console/voices": {
        const sound = Uint8Array.from(atob(text(body, "sound")), (letter) => letter.charCodeAt(0));
        const replaces = typeof body.replaces === "string" ? body.replaces : "";
        const made = { sentenceId: text(body, "sentenceId"), name: text(body, "name").trim(), replaces, seconds: Math.round((sound.length - 44) / 48_000) };
        if (String.fromCharCode(...sound.subarray(0, 4)) !== "RIFF") return refuse(409, "invalid_sound", "This is not a recording that Bluebox can use. Record it again.");
        if (made.sentenceId !== this.#sentence) return refuse(409, "NOT_FOUND", "This sentence is too old. Ask for a new one.");
        if (!(await this.personSays())) return refuse(409, "person_required", NO_YES);
        this.recordings.push(made);
        if (!this.hearsTheSentence) return refuse(409, "VOICE_CHECK", NOT_HEARD);
        this.#sentence = "";
        const kept: VoiceKept = { voiceId: `voice_made_${String(this.recordings.length)}`, name: made.name, line: OWN_LINE, kind: "own" };
        this.voices = [...this.voices.filter((each) => each.voiceId !== replaces), kept];
        this.pickedVoice = kept.voiceId;
        return Response.json({ ...kept, isChosen: true });
      }
      default:
        return undefined;
    }
  }

  #account(): Fields {
    if (this.key === null) return { lastFour: null, voice: null, left: null, problem: null, freeCall: null };
    const problem = this.key === GOOD_KEY ? (this.problem ?? (this.voice === null ? "NO_VOICE" : this.left > 0 || this.freeCall?.answer === "ItIsThere" ? null : "NO_MONEY")) : "SIGN_IN";
    return { lastFour: this.key.slice(-4), voice: this.voice, left: this.freeCall?.answer === "ItIsThere" ? null : this.left, problem, freeCall: this.freeCall };
  }

  #setUp(): Fields {
    return { platform: "darwin", helperAppPath: "/Users/ann/Library/BlueboxHelper.app", helperAppExists: true, accessibilityTrusted: this.mayHangUp, blackHoleReady: this.mayHearAndSpeak, carrierSipReady: false, carrierStreamsReady: false, items: [{ id: "sound-bridge", status: this.isWhole ? "ready" : "optional" }] };
  }

  async #act(action: string, payload: Fields): Promise<Response | undefined> {
    const id = text(payload, "callId");
    const number = normalizePhoneNumber(text(payload, "destination")) ?? "";
    switch (action) {
      case "saveNumber":
        if (!this.policy.addressBook.includes(number)) this.policy = { ...this.policy, addressBook: [...this.policy.addressBook, number] };
        this.names = { ...this.names, [number]: text(payload, "name") };
        return undefined;
      case "allowCallsAgain":
        this.policy = { ...this.policy, neverAgain: this.policy.neverAgain.filter((each) => each !== number) };
        return undefined;
      case "forgetNumber": {
        const { [number]: _gone, ...others } = this.names;
        this.policy = { ...this.policy, addressBook: this.policy.addressBook.filter((each) => each !== number) };
        this.names = others;
        return undefined;
      }
      case "forgetCall": {
        if (this.live()?.callId === id) return refuse(409, "action_rejected");
        const { [id]: _said, ...said } = this.said;
        this.said = said;
        this.calls = this.calls.filter(({ callId }) => callId !== id);
        this.errands = this.errands.filter(({ places }) => !places.some(({ callId }) => callId === id));
        return undefined;
      }
      case "iphoneIsReady":
        this.iphoneIsReady = true;
        return undefined;
      case "setAsksFirst":
        if (payload.asks !== true && !(await this.personSays())) return refuse(409, "person_required");
        this.policy = { ...this.policy, asksFirst: payload.asks === true };
        return undefined;
      case "setCallerName": {
        const name = cleanCallerName(text(payload, "name"));
        if (name === "") return refuse(400, "invalid_name");
        this.callerName = name;
        return undefined;
      }
      case "prepareCall":
        this.#count += 1;
        this.calls = [...this.calls, { ...Call.emptyCall, callId: `call-${String(this.#count)}`, destination: number, voiceId: text(payload, "voiceId"), mode: "Rehearsal", status: "CallPrepared", task: text(payload, "objective"), startedAt: this.timeNow }];
        return undefined;
      case "stopEverything":
        this.#stops += 1;
        if (this.live() !== undefined) this.end("YouHungUp");
        return undefined;
      case "killCall":
        if (this.#stopBetweenCalls(id)) return undefined;
        if (payload.byHand === true ? !(await this.personSays()) : !this.hangUpWorks) {
          this.ends = { ...this.ends, [id]: "MaybeOnTheLine" };
          return payload.byHand === true ? refuse(409, "person_required") : refuse(409, "not_ended", "STILL ON THE LINE");
        }
        this.end("YouHungUp", this.#whatCameOut(id), id);
        return undefined;
      default:
        return refuse(400, "unknown_action");
    }
  }

  async #home(name: string, request: Request): Promise<Response> {
    const body = request.method === "GET" || name === "DELETE /api/console/key" || name.startsWith("DELETE /api/console/voices/") ? {} : fieldsOf(await request.json());
    const ofVoices = name.includes("/api/console/voices") ? await this.#answerVoices(name, body) : undefined;
    if (ofVoices !== undefined) return ofVoices;
    if (this.isTooOld && ["/key", "/key/start", "/test-call", "/wish", "/go", "/saved"].some((end) => name.endsWith(end))) return refuse(404, "not_found");
    switch (name) {
      case "GET /api/console/snapshot":
        return Response.json(this.snapshot());
      case "GET /api/console/setup":
        this.#looks += this.playsAlong && this.mayHangUp ? 1 : 0;
        this.mayHearAndSpeak ||= this.#looks > 2;
        return Response.json(this.#setUp());
      case "POST /api/console/setup/open":
        this.mayHangUp ||= this.playsAlong;
        return Response.json({ opened: { ok: true, detail: "" }, report: this.#setUp() });
      case "GET /api/console/key":
        this.#keyLooks += this.playsAlong && this.isSigningIn ? 1 : 0;
        if (this.#keyLooks === 2) this.key = GOOD_KEY;
        return Response.json(this.#account());
      case "POST /api/console/key":
        if (text(body, "key") !== GOOD_KEY) return refuse(400, "SIGN_IN");
        this.key = GOOD_KEY;
        return Response.json(this.#account());
      case "POST /api/console/key/start":
        this.isSigningIn = true;
        return Response.json({ address: new URL("/calls", request.url).href, word: "RIVER" });
      case "DELETE /api/console/key":
        this.key = null;
        return Response.json(this.#account());
      case "POST /api/console/test-call": {
        const sound = new Uint8Array(await testRecording(2).arrayBuffer());
        return Response.json({ said: aiSentence(this.callerName || "you"), sound: btoa(Array.from(sound, (byte) => String.fromCharCode(byte)).join("")) });
      }
      case "POST /api/console/wish":
        return this.#answerWish(body);
      case "POST /api/console/go":
        return this.#go(text(body, "wishId"));
      case "GET /api/console/saved":
      case "POST /api/console/saved":
      case "DELETE /api/console/saved":
        return this.#answerSaved(request.method, body);
      case "POST /api/console/action": {
        const action = text(body, "action");
        const payload = fieldsOf(body.payload);
        this.asked.push({ action, payload });
        return (await this.#act(action, payload)) ?? Response.json(this.snapshot());
      }
      default:
        return refuse(404, "not_found");
    }
  }

  async answer(request: Request): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/console/") && pathname !== "/health") return undefined;
    if (!this.running) return refuse(503, "off");
    if (pathname === "/health") return Response.json({ service: "bluebox" });
    if (this.locked) return refuse(401, "console_key_required");
    const name = `${request.method} ${pathname}`;
    this.seen.push(name);
    return await this.#home(name, request);
  }
}

const PIZZA: Place = { name: "Luigi's Pretty Good Pizza", number: "+16155550142", street: null };
const HOTELS: readonly Place[] = [
  { name: "The Almost Grand Hotel", number: "+14155550131", street: null },
  { name: "The Sleepy Moose", number: "+14155550133", street: null },
];

export function withPast(home: HomeStandIn): void {
  home.ready();
  home.policy = { ...home.policy, addressBook: [MOM, DENTIST, PIZZA.number, ...HOTELS.map(({ number }) => number)] };
  home.names = { [MOM]: "Mom", [DENTIST]: "Dentist", ...Object.fromEntries([PIZZA, ...HOTELS].map(({ name, number }) => [number, name])) };
  const [mom, dentist] = [{ name: "Mom", number: MOM, street: null }, { name: "Dentist", number: DENTIST, street: null }];
  home.hadCall([dentist], "Move my appointment to next week.", "TheyHungUp", { ending: "GotIt", answer: "Moved to Tuesday, January 5, at 10:30.", proof: "Tuesday at 10:30? That's right." }, 74);
  home.hadCall([mom], "Ask if she needs anything from the store.", "TheyHungUp", NO_OUTCOME, 50, [["TurnAgent", `${SAYS_FIRST} Do you need anything from the store?`], ["TurnCaller", "Tell Rose to call me herself."]]);
  home.hadCall([dentist], "Ask what a cleaning costs.", "NoAnswer", { ending: "NobodyPickedUp", answer: null, proof: null }, 26);
  home.hadCall(HOTELS, "A room tonight, for one person, under $150.", "TheyHungUp", { ending: "GotIt", answer: "The Sleepy Moose: One room, $129, kept for Rose until 9.", proof: "Sure, until 9." }, 5, [["TurnAgent", `${SAYS_FIRST} Do you have a room tonight, for one person, under $150?`], ["TurnCaller", "One left. $129. It faces the moose."], ["TurnAgent", "Can you keep it for Rose until 9?"], ["TurnCaller", "Sure, until 9."]]);
  home.hadCall([PIZZA], "A table for 4, Friday at 7.", "TheyHungUp", TABLE, 1);
}

export const SAVED: readonly SavedErrand[] = [
  { savedId: "saved-table", name: "Friday pizza", who: "Luigi's Pretty Good Pizza", what: "A table for 4, Friday at 7" },
  { savedId: "saved-mom", name: "What's for dinner?", who: "Mom", what: "Ask what they want for dinner" },
  { savedId: "saved-dentist", name: "Move the dentist", who: "Dentist", what: "Move my appointment to next week" },
];

const SCENES: Readonly<Record<string, (home: HomeStandIn) => void>> = {
  new: (home) => {
    home.callerName = "";
  },
  ready: (home) => void home.ready(),
  past: (home) => {
    withPast(home);
    home.saved = SAVED;
  },
  first: (home) => {
    home.ready();
    home.policy = { ...home.policy, addressBook: [] };
    home.names = {};
  },
  night: (home) => {
    home.ready().timeNow = Date.UTC(2026, 11, 31, 11);
  },
  "called-often": (home) => {
    home.ready().refusesToGo = "too_often";
  },
  "too-old": (home) => {
    home.isTooOld = true;
  },
  allowing: (home) => {
    home.key = GOOD_KEY;
  },
  "no-money": (home) => {
    home.ready().left = 0;
  },
  "few-minutes": (home) => {
    home.ready().left = 560_000;
  },
  "no-voice": (home) => {
    home.ready().voice = null;
  },
  "no-phone": (home) => {
    home.ready().iPhoneNear = false;
  },
  "cannot-hang-up": (home) => {
    home.ready().hangUpWorks = false;
  },
  locked: (home) => {
    home.locked = true;
  },
};

export function sceneOf(pathname: string): HomeStandIn | undefined {
  const [, name = ""] = /^\/stand-in\/home\/([a-z-]+)$/.exec(pathname) ?? [];
  const set = SCENES[name];
  if (set === undefined) return undefined;
  const home = new HomeStandIn();
  home.playsAlong = true;
  set(home);
  return home;
}

export const SCENE_NAMES = Object.keys(SCENES);
