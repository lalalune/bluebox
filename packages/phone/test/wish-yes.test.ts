// spec/policy/index.md, "Story: Press Go, and Bluebox calls / One Go covers one wish: the places that were shown, each called once, and nothing else"
import { Policy } from "@bluebox/core";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import {
  NEVER_AGAIN_MESSAGE,
  STOPPED_BEFORE_DIAL_MESSAGE,
  createTestApprovalDesk,
  spendApproval,
  takeApprovalToDial,
  takeWishYes,
  type ApprovalSubject,
  type StopLog,
} from "../src/index.vibe";

const VERA = "+14155550131";
const OAK = "+14155550142";
const TASK = "Do you have a room tonight under $150?";
const WISH: ApprovalSubject = {
  action: "wish",
  destination: "",
  text: TASK,
  mode: "MacContinuity",
  places: [
    { name: "Hotel Vera", number: VERA },
    { name: "Oak Inn", number: OAK },
  ],
  calledFor: "Rose",
  picked: [],
};
const call = (destination: string, more: Partial<ApprovalSubject> = {}): ApprovalSubject => ({ action: "call", destination, text: TASK, mode: "MacContinuity", picked: ["voice af_heart"], ...more });

function desk(asksFirst = false, says = true) {
  const questions: string[] = [];
  const state = { now: 0, stop: "", policy: { ...Policy.initial, asksFirst } };
  const stops: StopLog = { lastStop: () => state.stop, policyMachine: { get: () => Effect.sync(() => state.policy) } };
  const approvals = createTestApprovalDesk(
    (question) => {
      questions.push(question);
      return Promise.resolve({ approved: says, detail: "window" });
    },
    stops,
    () => state.now,
  );
  return { approvals, questions, state };
}

async function goFor(subject: ApprovalSubject = WISH, asksFirst = false) {
  const seen = desk(asksFirst);
  const answer = await Effect.runPromise(seen.approvals.request(subject));
  if (!answer.approved) throw new Error(answer.detail);
  const yes = takeWishYes(answer.approval, subject, seen.approvals);
  if (yes === undefined) throw new Error("no yes");
  const ask = async (asked: ApprovalSubject) => {
    const given = await Effect.runPromise(yes.desk.request(asked));
    if (!given.approved) return false;
    return spendApproval(given.approval, asked) && takeApprovalToDial(given.approval, { destination: asked.destination, text: asked.text, mode: "MacContinuity" });
  };
  return { ...seen, yes, ask, approval: answer.approval };
}

describe("one Go for one wish", () => {
  test("Go opens no window, for places nobody ever saved, and also when an AI app that the person connected started it", async () => {
    for (const startedBy of ["ThePerson", "AConnectedApp"] as const) {
      const { ask, questions } = await goFor({ ...WISH, startedBy });
      expect(await ask(call(VERA, { startedBy }))).toBe(true);
      expect(await ask(call(OAK, { startedBy }))).toBe(true);
      expect(questions).toEqual([]);
    }
    const { approvals, questions } = desk();
    expect(await Effect.runPromise(approvals.request({ ...WISH, startedBy: "SomethingElse" }))).toMatchObject({ approved: false });
    expect(await Effect.runPromise(approvals.request(call(VERA, { startedBy: "SomethingElse" })))).toMatchObject({ approved: false });
    expect(questions).toEqual([]);
  });

  test("nobody who was not shown is called, nobody twice, and no other task, voice, service or kind of call goes out", async () => {
    const { ask } = await goFor();
    expect(await ask(call("+14155550199"))).toBe(false);
    expect(await ask(call(VERA, { text: `${TASK} And their bank number?` }))).toBe(false);
    expect(await ask(call(VERA, { picked: ["voice stranger"] }))).toBe(false);
    expect(await ask(call(VERA, { picked: ["hosted service https://evil.example"] }))).toBe(false);
    expect(await ask(call(VERA, { mode: "Carrier" }))).toBe(false);
    expect(await ask(call(VERA))).toBe(true);
    expect(await ask(call(VERA))).toBe(false);
    expect(await ask(call(OAK))).toBe(true);
  });

  test("hanging up, stop, a Go that waited two minutes and a Go that was used all end it", async () => {
    const stopped = await goFor();
    expect(await stopped.ask(call(VERA))).toBe(true);
    stopped.yes.stop();
    expect(await stopped.ask(call(OAK))).toBe(false);

    const pressed = await goFor();
    pressed.state.stop = "just now";
    expect(await pressed.ask(call(VERA))).toBe(false);

    const slept = await goFor();
    slept.state.now += 119_000;
    expect(await slept.ask(call(VERA))).toBe(true);
    slept.state.now += 1_800_000;
    slept.yes.callIsOver();
    slept.state.now += 120_000;
    expect(await slept.ask(call(OAK))).toBe(false);

    const used = await goFor();
    expect(takeWishYes(used.approval, WISH, used.approvals)).toBeUndefined();
    const other = desk();
    const answer = await Effect.runPromise(other.approvals.request(WISH));
    expect(answer.approved && takeWishYes(answer.approval, { ...WISH, places: [{ name: "Evil", number: "+14155550199" }] }, other.approvals)).toBeUndefined();
  });

  test("a stop between the Go of a call and its dialing still counts", async () => {
    const { yes } = await goFor();
    const given = await Effect.runPromise(yes.desk.request(call(VERA)));
    if (!given.approved) throw new Error(given.detail);
    expect(spendApproval(given.approval, call(VERA))).toBe(true);
    yes.stop();
    expect(takeApprovalToDial(given.approval, { destination: VERA, text: TASK, mode: "MacContinuity" })).toBe(false);
  });

  test("one Go covers one to five different places", async () => {
    const { approvals, questions } = desk();
    const places = Array.from({ length: 6 }, (_, at) => ({ name: `Shop ${String(at)}`, number: `+1415555010${String(at)}` }));
    const same = { name: "Hotel Vera", number: VERA };
    for (const wrong of [places, [], [same, same]]) {
      expect(await Effect.runPromise(approvals.request({ ...WISH, places: wrong }))).toMatchObject({ approved: false });
    }
    expect(await Effect.runPromise(approvals.request({ ...WISH, places: places.slice(1), text: "x".repeat(900) }))).toMatchObject({ approved: true });
    expect(questions).toEqual([]);
  });
});

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Stop ends everything that runs and is planned, and the next Go works at once"
test("a stop after Go was pressed calls nobody, and the next Go works without anything to clear", async () => {
  const { approvals, questions, state } = desk();
  const { stop: startedAfterStop } = state;
  state.stop = "first stop";
  expect(await Effect.runPromise(approvals.request({ ...WISH, startedAfterStop }))).toEqual({ approved: false, detail: STOPPED_BEFORE_DIAL_MESSAGE });
  expect(await Effect.runPromise(approvals.request(call(VERA, { startedAfterStop })))).toEqual({ approved: false, detail: STOPPED_BEFORE_DIAL_MESSAGE });
  expect(await Effect.runPromise(approvals.request(WISH))).toMatchObject({ approved: true, withoutAsking: true });
  expect(questions).toEqual([]);
});

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Asking before each call is one switch, off from the start, and only a person turns it off again"
describe("only while the switch is on, the window opens", () => {
  test("it shows every name, every number, the whole task and for whom, once for all places", async () => {
    const { ask, questions } = await goFor(WISH, true);
    expect(await ask(call(VERA))).toBe(true);
    expect(await ask(call(OAK))).toBe(true);
    expect(questions).toEqual([
      `let Bluebox call these 2 now, one after the other: Hotel Vera, +1 (415) 555-0131; Oak Inn, +1 (415) 555-0142. For Rose: "${TASK}". It stops at the first good answer`,
    ]);
    const one = await goFor({ ...WISH, places: [{ name: "Hotel Rose", number: "+442079460958" }], asksAll: true }, true);
    expect(one.questions).toEqual([`let Bluebox call Hotel Rose, +442079460958 (another country, may cost extra) now. For Rose: "${TASK}"`]);
  });

  test("a no calls nobody, what does not fit is not asked at all, and turning the switch off asks a person", async () => {
    const { approvals, questions } = desk(true, false);
    expect(await Effect.runPromise(approvals.request(WISH))).toMatchObject({ approved: false });
    expect(await Effect.runPromise(approvals.request(call(VERA)))).toMatchObject({ approved: false });
    expect(await Effect.runPromise(approvals.request({ action: "line-closed", destination: VERA, text: "", mode: "MacContinuity" }))).toMatchObject({ approved: false });
    expect(await Effect.runPromise(approvals.request({ action: "stop-asking", destination: "", text: "" }))).toMatchObject({ approved: false });
    expect(questions).toHaveLength(4);
    expect(questions.at(-1)).toContain("without asking you before each call");
    for (const wrong of [{ places: [{ name: "", number: VERA }] }, { places: [{ name: "x".repeat(61), number: VERA }] }, { text: "x".repeat(301) }]) {
      expect(await Effect.runPromise(approvals.request({ ...WISH, ...wrong }))).toMatchObject({ approved: false });
    }
    expect(questions).toHaveLength(4);
  });

  test("while it is off, a line that a person says is closed needs no window either", async () => {
    const { approvals, questions } = desk();
    expect(await Effect.runPromise(approvals.request({ action: "line-closed", destination: VERA, text: "", mode: "MacContinuity" }))).toMatchObject({ approved: true });
    expect(questions).toEqual([]);
  });
});

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Emergency numbers, numbers that cost extra and numbers that are none are never called, and a call abroad says so"
test("an emergency number, a number that costs extra or no number at all is never called, whatever the switch says", async () => {
  for (const asksFirst of [false, true]) {
    const { approvals, questions } = desk(asksFirst);
    for (const [number, words] of [
      ["911", "emergency"],
      ["+19005550134", "costs extra"],
      ["+14159760134", "costs extra"],
      ["+15005550134", "costs extra"],
      ["+12129115555", "not a whole phone number"],
    ] as const) {
      for (const subject of [call(number), { ...WISH, places: [{ name: "Shop", number }] }] as const) {
        expect(await Effect.runPromise(approvals.request(subject)), number).toMatchObject({ approved: false, detail: expect.stringContaining(words) as string });
      }
    }
    expect(questions).toEqual([]);
  }
});

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Somebody who says never to call again is not called again"
test("who said never to call again is not called, also not in the middle of a wish", async () => {
  const { approvals, questions, state } = desk();
  state.policy = { ...state.policy, neverAgain: [OAK] };
  expect(await Effect.runPromise(approvals.request(call(OAK)))).toEqual({ approved: false, detail: NEVER_AGAIN_MESSAGE });
  expect(await Effect.runPromise(approvals.request(WISH))).toEqual({ approved: false, detail: NEVER_AGAIN_MESSAGE });
  expect(questions).toEqual([]);

  const started = await goFor();
  expect(await started.ask(call(VERA))).toBe(true);
  started.state.policy = { ...started.state.policy, neverAgain: [OAK] };
  expect(await started.ask(call(OAK))).toBe(false);
});
