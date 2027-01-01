import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import {
  CLOUD_ADDRESS,
  Call,
  DEFAULT_VOICE_ID,
  cleanCallerName,
  isVoiceId,
  normalizePhoneNumber,
  sha256Hex,
  taskInWords,
  timeThere,
  toErrorMessage,
  whyThisTaskIsRefused,
  type Policy,
} from "@bluebox/core";
import { searchContacts } from "@bluebox/mcp";
import {
  MAC_STILL_ON_THE_LINE,
  NOT_APPROVED_MESSAGE,
  approvedText,
  giveAudioBack,
  hangUpMacLine,
  lookForMacCall,
  parseRoutePair,
  planCall,
  planMatches,
  spendApproval,
  takeApprovalToDial,
  waitForOldAudio,
  wasJustDialed,
  whyMacLineCouldNotEnd,
  whyVirtualMicrophoneIsTaken,
  type ApprovalDesk,
  type ApprovalSubject,
  type AudioRoute,
  type BlueboxStoreHandle,
  type PersonApproval,
  type PhoneUi,
  type RouteHelper,
} from "@bluebox/phone";
import { inspectVoiceEnvironment } from "@bluebox/voice";
import { Duration, Effect } from "effect";
import {
  chosenBrainUrl,
  discoverLiveBrain,
  generateBrainReply,
  type ChatTurnMessage,
  type DiscoveredBrain,
} from "./brain.ts";
import { resolvePhoneUiBin, runBlueboxHelper } from "./setup.ts";
import {
  GENERAL_CALL_TASK,
  LONGEST_GOODBYE_MS,
  STOP_SIGNALS,
  TOO_LONG_GOODBYE,
  TOO_LONG_MESSAGE,
  TOO_LONG_OUTCOME,
  approvalDeskOf,
  approveLiveDial,
  createCliVoiceClient,
  ensureLiveCallRecord,
  noteCalled,
  NOBODY_PICKED_UP_OUTCOME,
  NO_PHONE_OUTCOME,
  SOUND_BRIDGE_MISSING,
  THEY_HUNG_UP_OUTCOME,
  recordCallTrouble,
  watchCallStop,
  whyNobodyMayCall,
} from "../context.ts";
import { announceNote, createLineNote } from "../call-note.ts";
import { holdTheMacLine, promptAfter, talkWhileTheyListen, type MacHold, type MacTalk } from "../hold/attach.ts";
import { MARK_AS_FREE, whyItEnded } from "../free-call.ts";
import { HOLD_GOODBYE, MESSAGE_GOODBYE } from "../hold/keeper.ts";
import type { LineEvent } from "../hold/line-sound.ts";
import {
  NOT_A_NAME_MESSAGE,
  NO_NAME_MESSAGE,
  answerWhetherItIsAnAi,
  callPrompt,
  withoutSayingItAgain,
  nameInTask,
  onlyTrueText,
  openWith,
  readCallerName,
  saveCallerName,
  sayOnlyWhoItIs,
  taskAlone,
  taskForAnAgent,
  type FirstWords,
} from "../first-words.ts";
import {
  ONE_MOMENT,
  SAY_AGAIN,
  SORRY_GOODBYE,
  SOUND_RATE,
  answerInSentences,
  askInOneBreath,
  createTroubleCounter,
  describeHostedBrain,
  onlyIfTheBrainAnswers,
  openHostedCall,
  pickVoice,
  type HostedCall,
  type Turn,
} from "../hosted-call.ts";
import { createBridgeVoice, type BridgeEvent, type BridgeVoice } from "../hosted-mac.ts";
import { HostedTrouble, chooseEngines, connectHosted, isRefusal, readPickedVoice, type HostedEngines } from "../hosted.ts";
import { taskAsTheBrainReadsIt } from "../ordinary.ts";
import { envForTheBridge, type CliContext, type CommandResult } from "../runner.ts";
import { askConnectedAgent, connectToRelay, type CallerRelay } from "../relay.ts";
import { dialSipCall } from "../sip-client.ts";
import { createTalkOrder, oneAfterTheOther, type AnswerAsk, type WhenToBegin } from "../talk-order.ts";

export interface LiveCallCliOptions {
  readonly to: string;
  readonly voiceId: string;
  readonly objective: string;
  readonly holdMinutes?: number;
  readonly callerName?: string;
  readonly askForName?: () => Promise<string>;
  readonly blueboxUrl: string;
  readonly dataDir: string;
  readonly mode?: "MacContinuity" | "Carrier";
  readonly sipHost?: string;
  readonly sipPort?: number;
  readonly sipUser?: string;
  readonly sipPassword?: string;
  readonly sipFrom?: string;
  readonly llmUrl?: string;
  readonly llmModel?: string;
  readonly local?: boolean;
  readonly dryRun: boolean;
  readonly autoUi: boolean;
  readonly audibleTap?: boolean;
  readonly monitorDevice?: string;
  readonly outputDevice: string;
  readonly prepared?: PreparedPlan;
  readonly onPlaced?: (callId: string) => void;
  readonly first?: FirstWords;
  readonly startedBy?: Policy.StartedBy;
  readonly startedAfterStop?: string;
  readonly isJudged?: boolean;
}

interface PreparedPlan {
  readonly callId: string;
  readonly unchanged: () => boolean;
}

interface TurnMark {
  readonly isAnswered: boolean;
  readonly turn: Turn;
}

interface DuplexEvent extends BridgeEvent, Pick<LineEvent, "rate" | "sound"> {
  readonly mark?: TurnMark | undefined;
  readonly ttsLatencyMs?: number;
  readonly durationMs?: number;
  readonly inputSource?: string;
  readonly outputDevice?: string;
  readonly monitorDevice?: string;
  readonly stage?: string;
  readonly detail?: string;
}

const MAX_LIVE_HISTORY_TURNS = 24;
const VOICE_KILL_GRACE_MS = 400;
const HANG_UP_RETRY_MS = 500;
const LOUD_EVERY_TRIES = 5;
const OPEN_TIMEOUT_MS = 30_000;
const GOODBYE_TAIL_MS = 700;
const END_LOOK_MS = 700;
const LOOKS_UNTIL_THEY_HUNG_UP = 3;
const PICKUP_LOOK_MS = 300;
const FIRST_MOVE_LOOK_MS = 50;
const SHORTEST_WORDS_MS = 220;
const PRESS_CALL_MESSAGE = "Press Call in the small window at the top right of your Mac within a minute, or nobody is called.";
const ANOTHER_NUMBER_MESSAGE =
  "The small window at the top right of your Mac is for another number, so Bluebox did not press it: close it, and press Call in the one for this call.";
const NOBODY_PRESSED_CALL = "nobody pressed Call on this Mac within a minute";
const NOT_PRESSED_MESSAGE =
  "Nobody was called, because nobody pressed Call in the small window on your Mac within a minute. Your microphone is back, and the waiting cost nothing.";
const NO_PHONE_MESSAGE = "Your Mac could not reach your iPhone, so nobody was called. Is the iPhone on, near this Mac and on the same Wi-Fi?";
export const DEFAULT_BLUEBOX_URL = "http://127.0.0.1:4290";

function writeProgress(ctx: CliContext, text: string): void {
  if (ctx.json) {
    ctx.io.writeErr(text);
  } else {
    ctx.io.writeOut(text);
  }
}

export function takePreparedCall(
  store: BlueboxStoreHandle,
  callId: string,
):
  | {
      readonly ok: true;
      readonly options: Pick<LiveCallCliOptions, "to" | "voiceId" | "objective" | "prepared"> & {
        readonly mode: "MacContinuity" | "Carrier";
      };
    }
  | { readonly ok: false; readonly message: string } {
  const read = () =>
    Effect.runSync(
      Effect.all([store.callMachine.get(), store.getCallRecord(callId).pipe(Effect.catch(() => Effect.succeed(undefined)))]),
    );
  const [calls, record] = read();
  const session = Call.findCall(calls.calls, callId);
  if (session.callId === "") {
    return { ok: false, message: `There is no prepared call "${callId}" in this Bluebox folder. See: pnpm bluebox call status` };
  }
  if (session.status !== "CallPrepared") {
    return { ok: false, message: `The prepared call "${callId}" was used already (${session.status}). Prepare it again to call again.` };
  }
  if (session.mode === "Rehearsal") {
    return { ok: false, message: `"${callId}" is a rehearsal and calls nobody. Start it with: pnpm bluebox call dial ${callId}` };
  }
  if (!isVoiceId(session.voiceId)) {
    return { ok: false, message: `The voice name of "${callId}" is not a valid one. Nothing was called. Prepare the call again.` };
  }
  const plan = planCall(session, approvedText(record));
  return {
    ok: true,
    options: {
      to: plan.destination,
      voiceId: plan.voiceId,
      objective: plan.objective || GENERAL_CALL_TASK,
      mode: session.mode,
      prepared: {
        callId,
        unchanged: () => {
          const [latest, latestRecord] = read();
          const stored = Call.findCall(latest.calls, callId);
          return stored.voiceId === plan.voiceId && planMatches(plan, stored, approvedText(latestRecord));
        },
      },
    },
  };
}

function claimPreparedCall(store: BlueboxStoreHandle, { callId }: PreparedPlan, placedAs: string): boolean {
  return Effect.runSync(
    Effect.gen(function* () {
      yield* store.callMachine.send({ type: "endCall", callId, hangupConfirmed: true });
      const record = yield* store.getCallRecord(callId);
      const now = Date.now();
      if (record !== undefined) {
        yield* store.upsertCallRecord({ ...record, status: "CallEnded", outcome: `placed as ${placedAs}`, updatedAt: now, endedAt: now });
      }
      return true;
    }).pipe(Effect.catch(() => Effect.succeed(false))),
  );
}

async function resolveDestinationOrContact(
  rawTo: string,
): Promise<
  | { readonly ok: true; readonly destination: string; readonly matchedContact?: string }
  | { readonly ok: false; readonly message: string }
> {
  const direct = normalizePhoneNumber(rawTo);
  if (direct !== undefined) {
    return { ok: true, destination: direct };
  }
  const contacts = await searchContacts(rawTo, { limit: 5 });
  if (!contacts.supported) {
    return {
      ok: false,
      message: `"${rawTo}" is not a valid E.164 phone number and Contacts lookup is unavailable (${contacts.reason ?? "unsupported"}).`,
    };
  }
  const reachable = contacts.contacts.flatMap((contact) =>
    [...new Set(contact.phones.flatMap((phone) => phone.e164 ?? []))].map((destination) => ({ contact, destination })),
  );
  const [only] = reachable;
  if (only === undefined) {
    return {
      ok: false,
      message: `No phone number found for contact "${rawTo}". Pass an E.164 number or run "pnpm bluebox contacts search ${rawTo}".`,
    };
  }
  if (reachable.length > 1 || contacts.truncated) {
    return {
      ok: false,
      message: [
        `"${rawTo}" matches more than one number, so nobody was called. Pass the number you mean:`,
        ...reachable.map(({ contact, destination }) =>
          `  ${destination}  ${contact.name}${contact.organization ? ` (${contact.organization})` : ""}`,
        ),
      ].join("\n"),
    };
  }
  return { ok: true, destination: only.destination, matchedContact: only.contact.name };
}

function audioRouteHelper(routeBin: string): RouteHelper {
  return async (args) => (await promisify(execFile)(routeBin, [...args], { encoding: "utf8", timeout: 4000 })).stdout;
}

async function readAudioRoute(route: RouteHelper): Promise<AudioRoute> {
  const current = parseRoutePair(await route(["--json"]));
  if (!current?.input || !current.output) {
    throw new Error("Could not read which microphone and speakers this Mac uses now, so they could not be given back after the call.");
  }
  return current;
}

async function whyMicrophoneIsBusy(
  store: BlueboxStoreHandle,
  route: RouteHelper,
  virtualMic: string,
): Promise<string | undefined> {
  const lease = await Effect.runPromise(store.readAudioRouteLease());
  if (lease?.needsHangup === true) {
    return `Another Bluebox call (${lease.callId}) is using the microphone, and only one Mac call can run at a time. End it first: pnpm bluebox call kill-all`;
  }
  return whyVirtualMicrophoneIsTaken(await readAudioRoute(route), virtualMic);
}

function borrowMicrophone(ctx: CliContext, route: RouteHelper, before: AudioRoute, virtualMic: string) {
  let taking: Promise<unknown> | undefined;
  let problem = "";
  let fallback: AudioRoute | undefined;
  return {
    problem: () => problem,
    take: async () => {
      taking = route([virtualMic, before.output]);
      await taking;
    },
    giveBack: async () => {
      const taken = taking;
      taking = undefined;
      if (taken === undefined) return;
      await taken.catch(() => undefined);
      const given = await Effect.runPromise(giveAudioBack(route, before, virtualMic));
      problem = given.problem;
      if (problem !== "") {
        ctx.io.writeErr(`\u0007[bluebox] ${problem}\n`);
        return;
      }
      writeProgress(ctx, `[bluebox] Restored CoreAudio -> input="${given.route.input}", output="${given.route.output}"\n`);
      if (given.route.input !== before.input || given.route.output !== before.output) fallback = given.route;
    },
    waitForHeadset: async () => {
      if (fallback === undefined) return;
      const now = await Effect.runPromise(waitForOldAudio(route, before, fallback));
      ctx.io.writeErr(
        now.input === before.input
          ? `[bluebox] "${before.input}" is back and in use again.\n`
          : `[bluebox] Your microphone from before, "${before.input}", is gone. This Mac now uses "${now.input}".\n`,
      );
    },
  };
}

function writeToVoice(voice: ReturnType<typeof spawn> | null, payload: Record<string, unknown>): void {
  if (!voice || voice.exitCode !== null || !voice.stdin || voice.stdin.destroyed || !voice.stdin.writable) {
    return;
  }
  try {
    voice.stdin.write(`${JSON.stringify(payload)}\n`);
  } catch {
    return;
  }
}

async function acquireLiveCallLifecycle(params: {
  readonly store: BlueboxStoreHandle;
  readonly callId: string;
  readonly destination: string;
  readonly voiceId: string;
  readonly objective: string;
  readonly outputDevice: string;
  readonly prevRoute: AudioRoute;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly result: CommandResult }> {
  const { store, callId, destination, voiceId, objective, outputDevice, prevRoute } = params;
  let callState = await Effect.runPromise(store.callMachine.get());
  const idempotencyKey = sha256Hex(`${callId}:${destination}:MacContinuity:${voiceId}`).slice(0, 24);
  if (
    Call.enabled(callState, {
      type: "prepareCall",
      callId,
      idempotencyKey,
      destination,
      voiceId,
      mode: "MacContinuity",
      recordRequested: false,
    })
  ) {
    callState = await Effect.runPromise(
      store.callMachine.send({
        type: "prepareCall",
        callId,
        idempotencyKey,
        destination,
        voiceId,
        mode: "MacContinuity",
        recordRequested: false,
      }),
    );
  }
  if (!Call.canArmCall(callState, callId)) {
    return {
      ok: false,
      result: {
        ok: false,
        exitCode: 1,
        message: `CoreAudio route lease is currently held by "${callState.audioLeaseOwner || "another call"}". Hang up or run "pnpm bluebox call kill-all" first.`,
      },
    };
  }
  const leaseAcquired = await Effect.runPromise(
    store
      .acquireAudioRouteLease({
        callId,
        previousInput: prevRoute.input,
        previousOutput: prevRoute.output,
        activeInput: outputDevice,
        activeOutput: prevRoute.output,
      })
      .pipe(Effect.as(true), Effect.catch(() => Effect.succeed(false))),
  );
  if (!leaseAcquired) {
    return {
      ok: false,
      result: {
        ok: false,
        exitCode: 1,
        message: "CoreAudio route lease conflict: another Bluebox process holds the audio lease. Only one Mac call can run at a time.",
      },
    };
  }
  const taken = whyVirtualMicrophoneIsTaken(prevRoute, outputDevice);
  if (taken !== undefined) {
    await Effect.runPromise(store.releaseAudioRouteLease(callId, true));
    return { ok: false, result: { ok: false, exitCode: 1, message: taken } };
  }
  callState = await Effect.runPromise(store.callMachine.send({ type: "armCall", callId }));
  if (Call.canMarkArmed(callState, callId)) {
    callState = await Effect.runPromise(store.callMachine.send({ type: "markArmed", callId }));
  }
  if (Call.canStartLive(callState, callId)) {
    await Effect.runPromise(store.callMachine.send({ type: "startLive", callId }));
  }
  await ensureLiveCallRecord(store, {
    callId,
    destination,
    voiceId,
    mode: "MacContinuity",
    objective,
    transport: "mac-continuity",
    status: "CallLive",
  });
  return { ok: true };
}

async function releaseLiveCallLifecycle(params: {
  readonly store: BlueboxStoreHandle;
  readonly callId: string;
  readonly destination: string;
  readonly voiceId: string;
  readonly objective: string;
  readonly turnCount: number;
  readonly stoppedBy: string;
  readonly overOutcome: string;
  readonly microphoneProblem: string;
}): Promise<void> {
  const { store, callId, destination, voiceId, objective, turnCount, stoppedBy, overOutcome, microphoneProblem } = params;
  const latestCalls = await Effect.runPromise(store.callMachine.get().pipe(Effect.catch(() => Effect.succeed(undefined))));
  if (
    latestCalls &&
    stoppedBy === "" &&
    Call.enabled(latestCalls, { type: "completeCall", callId, hangupConfirmed: true })
  ) {
    await Effect.runPromise(
      store.callMachine.send({ type: "completeCall", callId, hangupConfirmed: true }).pipe(Effect.catch(() => Effect.void)),
    );
  } else if (latestCalls && Call.enabled(latestCalls, { type: "killCall", callId, hangupConfirmed: true })) {
    await Effect.runPromise(
      store.callMachine.send({ type: "killCall", callId, hangupConfirmed: true }).pipe(Effect.catch(() => Effect.void)),
    );
  }
  await Effect.runPromise(store.releaseAudioRouteLease(callId, true).pipe(Effect.catch(() => Effect.void)));
  await ensureLiveCallRecord(store, {
    callId,
    destination,
    voiceId,
    mode: "MacContinuity",
    objective,
    transport: "mac-continuity",
    status: stoppedBy === "" ? "CallCompleted" : "CallKilled",
    turnCount,
    outcome: microphoneProblem !== "" ? microphoneProblem : stoppedBy === "" ? overOutcome : `stopped: ${stoppedBy}`,
    ended: true,
  });
}

function buildLiveDuplexArgs(params: {
  readonly duplexScript: string;
  readonly options: LiveCallCliOptions;
  readonly audioTapBin: string;
  readonly voiceId: string;
  readonly callId: string;
  readonly isBridge: boolean;
}): string[] {
  const duplexArgs = [
    params.duplexScript,
    "duplex",
    ...(params.isBridge ? ["--bridge", "--line"] : ["--bluebox-url", params.options.blueboxUrl, "--stt-model", "phonon-2", "--voice", params.voiceId]),
    "--output-device",
    params.options.outputDevice,
    "--tap-bin",
    params.audioTapBin,
    "--call-id",
    params.callId,
    "--silence-hold-ms",
    "380",
  ];
  if (params.options.audibleTap) {
    duplexArgs.push("--no-mute-tap");
  }
  if (params.options.monitorDevice && params.options.monitorDevice.trim() !== "") {
    duplexArgs.push("--monitor-device", params.options.monitorDevice.trim());
  }
  return duplexArgs;
}

interface MacLineState {
  readonly store: BlueboxStoreHandle;
  readonly callId: string;
  readonly phoneUi: PhoneUi;
  readonly warn: (text: string) => void;
  dialedAt: number;
  opened: boolean;
  neverOpened: boolean;
  opening: Promise<void>;
  pressing: Promise<void>;
  endSeen: boolean;
  askedForHand: boolean;
  hungUpByHand: boolean;
  pressesLater: boolean;
}

function newMacLine(line: Pick<MacLineState, "store" | "callId" | "phoneUi" | "warn">): MacLineState {
  return {
    ...line,
    dialedAt: 0,
    opened: true,
    neverOpened: false,
    opening: Promise.resolve(),
    pressing: Promise.resolve(),
    endSeen: false,
    askedForHand: false,
    hungUpByHand: false,
    pressesLater: false,
  };
}

function openTelUri(line: MacLineState, destination: string, onFailure: (detail: string) => void): void {
  line.dialedAt = Date.now();
  line.opened = false;
  line.opening = new Promise((resolve) => {
    const settle = () => {
      line.opened = true;
      resolve();
    };
    const dialer = spawn("open", [`tel:${destination}`], { stdio: "ignore", detached: true, timeout: OPEN_TIMEOUT_MS });
    dialer.once("error", (err) => {
      line.neverOpened = dialer.pid === undefined;
      settle();
      onFailure(err.message);
    });
    dialer.once("exit", (code) => {
      line.neverOpened ||= code !== null && code !== 0;
      settle();
      if (line.neverOpened) onFailure("no app on this Mac took the call");
    });
    dialer.unref();
  });
}

// spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out / The first words come after a hello or two quiet seconds, once and in one breath"
async function beginAfterPickUp(watch: {
  readonly route: RouteHelper;
  readonly isOver: () => boolean;
  readonly hasBegun: () => boolean;
  readonly onPickedUp: () => void;
  readonly move: () => void;
}): Promise<void> {
  const isDone = () => watch.isOver() || watch.hasBegun();
  while ((await watch.route(["--call-sound"]).catch(() => "")).trim() !== "on") {
    if (isDone()) return;
    await Effect.runPromise(Effect.sleep(Duration.millis(PICKUP_LOOK_MS)));
  }
  watch.onPickedUp();
  while (!isDone()) {
    watch.move();
    await Effect.runPromise(Effect.sleep(Duration.millis(FIRST_MOVE_LOOK_MS)));
  }
}

async function pressCall(line: MacLineState): Promise<"pressed" | "another-number" | "not-pressed"> {
  const pressed = line.phoneUi(["press", "--action", "call"]);
  line.pressing = pressed.then(() => undefined);
  await line.pressing;
  const answer = await pressed;
  return answer?.ok === true ? "pressed" : answer?.error === "another_number" ? "another-number" : "not-pressed";
}

// spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out / An iPhone that the Mac cannot reach is named, and never counts as somebody who did not pick up"; spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out / The Call window of the Mac is pressed only for the number of this call, and waits no longer than a minute"
async function watchMacLine(
  line: MacLineState,
  watch: {
    readonly isOver: () => boolean;
    readonly mayPress: () => boolean;
    readonly heardTheCall: () => boolean;
    readonly onNobodyPressed: () => void;
    readonly onGone: (wasReached: boolean) => void;
  },
): Promise<void> {
  let gone = 0;
  let firstShownAt = 0;
  let lastShownAt = 0;
  let lastSignAt = Date.now();
  while (!watch.isOver()) {
    const sign = await Effect.runPromise(lookForMacCall(line.phoneUi));
    const now = Date.now();
    if (sign === "end-button") {
      if (!line.endSeen) firstShownAt = now;
      lastShownAt = now;
      line.endSeen = true;
    }
    gone = line.endSeen && (sign === "nothing" || sign === "banner") ? gone + 1 : 0;
    if (gone >= LOOKS_UNTIL_THEY_HUNG_UP) {
      const shownMs = lastShownAt - firstShownAt + 2 * END_LOOK_MS;
      watch.onGone(Call.iPhoneWasReached(true, watch.heardTheCall(), Math.ceil(shownMs / 1000)));
      return;
    }
    if (line.endSeen || sign !== "nothing" || watch.heardTheCall()) lastSignAt = now;
    if (now - lastSignAt >= Call.secondsWithoutASign * 1000) {
      watch.onGone(false);
      return;
    }
    if (sign === "banner" && !line.endSeen) {
      const move = Call.windowMove("WindowOfThisCall", watch.mayPress(), Math.floor((now - line.dialedAt) / 1000));
      if (move === "TakeItAway") {
        watch.onNobodyPressed();
        return;
      }
      if (move === "PressCall") await pressCall(line);
    }
    await Effect.runPromise(Effect.sleep(Duration.millis(END_LOOK_MS)));
  }
}

function isMarkedToStop(line: MacLineState): boolean {
  const record = Effect.runSync(
    line.store.getCallRecord(line.callId).pipe(Effect.catch(() => Effect.succeed(undefined))),
  );
  return record?.outcome !== "";
}

async function askToPressCall(line: MacLineState, message: string): Promise<void> {
  line.warn(`[bluebox] ${message}\n`);
  await Effect.runPromise(line.store.recordCallTurn({ callId: line.callId, speaker: "TurnSystem", text: message }).pipe(Effect.catch(() => Effect.void)));
}

async function pressCallUnlessStopped(line: MacLineState, ctx: CliContext, stopAsked: () => boolean): Promise<void> {
  let seen: Awaited<ReturnType<typeof pressCall>> = "not-pressed";
  for (let attempt = 0; attempt < 10 && seen !== "pressed"; attempt += 1) {
    await Effect.runPromise(Effect.sleep(Duration.millis(attempt === 0 ? 900 : 400)));
    if (stopAsked() || line.endSeen) return;
    seen = await pressCall(line);
  }
  if (seen === "pressed") {
    writeProgress(ctx, "[bluebox] Pressed Call in the window of macOS.\n");
    return;
  }
  line.pressesLater = true;
  await askToPressCall(line, seen === "another-number" ? ANOTHER_NUMBER_MESSAGE : PRESS_CALL_MESSAGE);
}

async function askWhetherEndedByHand(line: MacLineState, approvals: ApprovalDesk, destination: string): Promise<void> {
  const subject = { action: "line-closed" as const, destination, text: "", mode: "MacContinuity" as const };
  const answer = await Effect.runPromise(approvals.request(subject));
  line.hungUpByHand ||= answer.approved && spendApproval(answer.approval, subject);
}

function untilVoiceEnds(voice: ReturnType<typeof spawn>, ctx: CliContext): Promise<void> {
  return new Promise((resolve) => {
    voice.once("error", (err) => {
      ctx.io.writeErr(`[bluebox] Duplex process error: ${err.message}\n`);
      resolve();
    });
    voice.once("close", () => resolve());
  });
}

async function silenceVoice(voice: ReturnType<typeof spawn> | null): Promise<void> {
  if (voice?.pid === undefined || voice.exitCode !== null || voice.signalCode !== null) return;
  const gone = new Promise<void>((resolve) => {
    voice.once("exit", () => resolve());
  });
  voice.kill("SIGTERM");
  await Promise.race([gone, Effect.runPromise(Effect.sleep(Duration.millis(VOICE_KILL_GRACE_MS)))]);
  voice.kill("SIGKILL");
  await gone;
}

async function closeMacLine(line: MacLineState): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    await line.pressing;
    const { opened } = line;
    if (line.neverOpened) return;
    const seen = await Effect.runPromise(
      hangUpMacLine(line.phoneUi, { endSeen: line.endSeen, justDialed: wasJustDialed(line.dialedAt) }),
    );
    if (seen === "gone" && opened) return;
    if (seen === "gone") {
      line.endSeen = true;
      await line.opening;
      continue;
    }
    line.endSeen ||= seen === "still-there";
    const record = await Effect.runPromise(
      line.store.getCallRecord(line.callId).pipe(Effect.catch(() => Effect.succeed(undefined))),
    );
    if (line.hungUpByHand || record?.outcome === "hung-up-by-hand") {
      if (seen === "cannot-see") return;
      line.hungUpByHand = false;
      await Effect.runPromise(line.store.ignoreHandClaim(line.callId).pipe(Effect.catch(() => Effect.void)));
      line.warn("[bluebox] The End button is still there, so the call is not over yet.\n");
    }
    line.askedForHand = true;
    if (attempt % LOUD_EVERY_TRIES === 0) {
      line.warn(
        `\u0007[bluebox] ${MAC_STILL_ON_THE_LINE} Trying again. Once you have ended it by hand, press Ctrl-C again or run: pnpm bluebox call hangup ${line.callId} --confirm\n`,
      );
    }
    await Effect.runPromise(Effect.sleep(Duration.millis(HANG_UP_RETRY_MS)));
  }
}

function watchGoodbye(hangUp: () => void) {
  let unspoken = 0;
  let isSaid = false;
  const hangUpAfter = (ms: number) => void Effect.runPromise(Effect.sleep(Duration.millis(ms))).then(hangUp);
  return {
    isSaid: () => isSaid,
    speaking: () => {
      unspoken += 1;
    },
    spoken: () => {
      unspoken -= 1;
      if (isSaid && unspoken <= 0) hangUpAfter(GOODBYE_TAIL_MS);
    },
    say: () => {
      isSaid = true;
      hangUpAfter(unspoken <= 0 ? GOODBYE_TAIL_MS : LONGEST_GOODBYE_MS);
    },
  };
}

function createMacSpeech(params: {
  readonly store: BlueboxStoreHandle;
  readonly callId: string;
  readonly voiceId: string;
  readonly voice: () => ReturnType<typeof spawn> | null;
  readonly bridge: () => BridgeVoice<TurnMark> | undefined;
  readonly hangUp: () => void;
}) {
  const { store, callId, voiceId } = params;
  const goodbye = watchGoodbye(params.hangUp);
  let turnCount = 0;
  return {
    goodbye,
    turnCount: () => turnCount,
    recordTurn: (speaker: "TurnAgent" | "TurnCaller", text: string) => {
      turnCount += 1;
      void Effect.runPromise(store.recordCallTurn({ callId, speaker, text })).catch(() => undefined);
    },
    speak: (text: string, when: WhenToBegin = "now"): string => {
      goodbye.speaking();
      const bridge = params.bridge();
      if (bridge !== undefined) return bridge.speak(text, when);
      writeToVoice(params.voice(), { type: "speak", text, voiceId, ...(when === "now" ? {} : { onlyIfQuiet: true }) });
      return "";
    },
    drop: (id: string) => params.bridge()?.drop(id),
  };
}

interface MacConversation {
  readonly store: BlueboxStoreHandle;
  readonly options: LiveCallCliOptions;
  readonly ctx: CliContext;
  readonly callId: string;
  readonly brain: DiscoveredBrain;
  readonly hosted: HostedCall | undefined;
  readonly relayHub: CallerRelay;
  readonly first: FirstWords;
  readonly speech: ReturnType<typeof createMacSpeech>;
  readonly isOver: () => boolean;
  readonly send: (message: Readonly<Record<string, unknown>>) => void;
  readonly onEnding: (outcome: string) => void;
  readonly stopNow: (why: string) => void;
}

// spec/call/hold.md, "Story: Wait on hold and get through a menu"
function waitOnTheMacLine(call: MacConversation, talk: MacTalk): MacHold | undefined {
  const { store, options, ctx, callId, hosted } = call;
  const showLine = createLineNote(store, callId);
  if (hosted === undefined) return undefined;
  return holdTheMacLine({
    ...talk,
    hosted,
    objective: options.objective,
    holdMinutes: options.holdMinutes ?? 0,
    soundRate: SOUND_RATE,
    isOver: () => call.isOver() || call.speech.goodbye.isSaid(),
    say: call.speech.speak,
    show: (shown) => {
      writeProgress(ctx, `[LINE] ${shown}\n`);
      showLine(shown);
    },
    note: (text) => void Effect.runPromise(store.recordCallTurn({ callId, speaker: "TurnSystem", text })).catch(() => undefined),
  });
}

function holdMacConversation(params: MacConversation) {
  const { store, options, ctx, callId, brain, hosted, first } = params;
  const { goodbye, speak, drop, recordTurn } = params.speech;
  const prompt = callPrompt(first, taskAlone(options.objective));
  const history: ChatTurnMessage[] = [];
  let failure = "";
  const mayTalk = () => !params.isOver() && !goodbye.isSaid() && line?.mayTalk() !== false;
  let isPickedUp = false;
  let theyHaveTalked = false;
  let quietSince = performance.now();
  let lastWordsAt = 0;

  const remember = (role: ChatTurnMessage["role"], content: string) => {
    history.push({ role, content });
    history.splice(0, Math.max(0, history.length - MAX_LIVE_HISTORY_TURNS));
  };
  const order = createTalkOrder({
    opening: { words: first.words, answersThem: first.asks },
    speak: (words, when) => {
      lastWordsAt = performance.now();
      return speak(words, when === "wait-for-quiet" && line?.isQuiet() === true ? "now" : when);
    },
    drop,
    answer: (ask) => answerThem(ask),
    theySaid: (words) => {
      recordTurn("TurnCaller", words);
      remember("user", words);
    },
    weSaid: (words, isAnswer) => {
      recordTurn("TurnAgent", words);
      if (isAnswer) remember("assistant", words);
    },
    hangUp: () => {
      if (!goodbye.isSaid()) goodbye.say();
    },
  });
  const sayOpening = () => order.open(!first.asks && theyHaveTalked);
  const lookAtTheOpening = () => {
    const quietSeconds = Math.floor((performance.now() - quietSince) / 1000);
    if (Call.firstMove(isPickedUp, false, theyHaveTalked, quietSeconds) === "SayTheOpening") sayOpening();
  };

  const beginTurn = createTroubleCounter();
  let lastTurn = beginTurn();
  const answerTrouble = (cause: unknown, mark: TurnMark = { isAnswered: false, turn: lastTurn }) => {
    if (params.isOver() || goodbye.isSaid()) return;
    const why = toErrorMessage(cause);
    ctx.io.writeErr(`[bluebox] ${why}\n`);
    if (mark.isAnswered && !isRefusal(cause)) {
      sayOpening();
      return;
    }
    const isWaiting = line?.isWaiting() === true;
    const next = isWaiting ? "goodbye" : mark.turn.wordsAfter(cause);
    if (next === "nothing") return;
    void recordCallTrouble(store, callId, cause);
    if (!isWaiting || order.opening() === "is-over") order.sayInstead(next === "goodbye" ? SORRY_GOODBYE : SAY_AGAIN, next === "goodbye");
    if (next === "ask-again") return;
    failure = `The call ended early. ${why}`;
    params.onEnding(`${whyItEnded(cause)}: ${why}`);
    goodbye.say();
  };

  const answerCaller = async (heard: string, turnPrompt: string, speakSoon: (sentence: string) => void) => {
    const startedAt = performance.now();
    const agentReply = await askConnectedAgent({ relayHub: params.relayHub, brain, callId, heard, objective: taskForAnAgent(first, options.objective) });
    if (agentReply !== undefined) {
      return { ...agentReply, spoken: onlyTrueText(first, agentReply.spoken, SAY_AGAIN), isSpoken: false, latencyMs: Math.round(performance.now() - startedAt) };
    }
    const turns = oneAfterTheOther(history).slice(-12);
    if (hosted === undefined) {
      const reply = await generateBrainReply(brain, turnPrompt, turns, 42);
      return { ...reply, spoken: onlyTrueText(first, reply.spoken, SAY_AGAIN), isSpoken: false };
    }
    return { ...(await hosted.answer(turnPrompt, turns, speakSoon)), isSpoken: true };
  };

  // spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely / Nobody on a real line is left in silence when the hosted service stops answering"
  const askForAMoment = async (askedAt: number) => {
    await Effect.runPromise(Effect.sleep(Duration.seconds(Call.secondsUntilAMoment)));
    if (hosted === undefined || lastWordsAt > askedAt || !mayTalk()) return;
    order.say(ONE_MOMENT);
  };

  const answerThem = async ({ heard, hello, say, isDropped }: AnswerAsk): Promise<{ readonly endCall: boolean }> => {
    const turn = lastTurn;
    turn.start();
    const itIsAnAi = answerWhetherItIsAnAi(first, heard) || hello;
    if (itIsAnAi !== "") say(itIsAnAi);
    const turnPrompt = promptAfter(prompt, itIsAnAi, hello !== "");
    const talk = talkWhileTheyListen(mayTalk, say);
    try {
      const { spoken, endCall, latencyMs, isSpoken } = await answerCaller(heard, turnPrompt, itIsAnAi === "" ? talk.say : (sentence) => talk.say(withoutSayingItAgain(sentence)));
      if (isDropped()) return { endCall: false };
      if (spoken !== "") writeProgress(ctx, `[BRAIN] (${String(latencyMs)}ms) ${spoken}\n`);
      if (spoken !== "" && !isSpoken) talk.say(spoken);
      turn.done();
      return talk.over(endCall);
    } catch (cause: unknown) {
      if (hosted === undefined) ctx.io.writeErr(`[bluebox] Brain error: ${String(cause)}\n`);
      else if (!isDropped()) answerTrouble(cause, { isAnswered: false, turn });
      return { endCall: false };
    }
  };

  const takeHeard = (evt: DuplexEvent, hello = "") => {
    const heard = (evt.text ?? "").trim();
    const alnum = heard.replace(/[^a-zA-Z0-9]/g, "");
    if (alnum.length < 2 || (typeof evt.audioMs === "number" && evt.audioMs < SHORTEST_WORDS_MS)) {
      lastWordsAt = performance.now();
      order.heardNothing();
      return;
    }
    writeProgress(ctx, `[CALLER] (${String(evt.sttLatencyMs ?? 0)}ms ${evt.engine ?? "stt"}) ${heard}\n`);
    if (params.isOver() || goodbye.isSaid()) {
      recordTurn("TurnCaller", heard);
      return;
    }
    theyHaveTalked = true;
    sayOpening();
    const { isAnswered, turn } = evt.mark ?? { isAnswered: false, turn: beginTurn() };
    if (isAnswered) {
      order.heardBefore(heard);
      return;
    }
    lastTurn = turn;
    order.heard(heard, hello);
  };

  // spec/call/hold.md, "Story: Wait on hold and get through a menu / Every new person hears first that they talk with an AI, and it is not repeated while they talk"
  const greet = (heard: string) => {
    if (order.opening() === "is-over") {
      if (heard !== "") takeHeard({ type: "heard", text: heard }, sayOnlyWhoItIs(first.callerName).words);
      return;
    }
    if (heard !== "") {
      writeProgress(ctx, `[CALLER] ${heard}\n`);
      theyHaveTalked = true;
      if (first.asks) order.heardBefore(heard);
      else order.heard(heard);
    }
    order.open(true);
  };
  const line = waitOnTheMacLine(params, {
    greet,
    introduce: () => (order.opening() === "is-over" ? order.say(first.words) : order.open(true)),
    theyStopped: order.theyStopped,
    heardNothing: order.heardNothing,
    sayGoodbye: order.say,
    answer: (heard) => {
      void askForAMoment(performance.now());
      takeHeard({ type: "heard", text: heard });
    },
    finish: (outcome, words) => {
      params.onEnding(outcome);
      if (words !== "" && order.opening() === "is-over") order.say(words);
      goodbye.say();
    },
    trouble: (cause) => {
      order.earsFailed();
      answerTrouble(cause, { isAnswered: false, turn: beginTurn() });
    },
  });

  const onEvent = (evt: DuplexEvent) => {
    if (evt.type === "ready") {
      writeProgress(ctx, `[bluebox] Duplex ready (in=${evt.inputSource ?? "tap"}, out=${evt.outputDevice ?? options.outputDevice})\n`);
      return;
    }
    const isAboutTheOpening = evt.text === undefined || evt.text === first.words;
    const couldNotSpeak = evt.type === "error" && evt.stage === "speak";
    if (couldNotSpeak && order.opening() === "is-given" && isAboutTheOpening) {
      failure = `The AI sentence could not be spoken: ${evt.detail ?? "unknown error"}`;
      params.stopNow("the AI sentence could not be spoken");
      return;
    }
    if (evt.type === "unsaid" && order.opening() === "is-given") {
      theyHaveTalked = false;
      quietSince = performance.now();
    }
    if (evt.type === "spoke" || evt.type === "unsaid" || couldNotSpeak) {
      order.take(evt);
      goodbye.spoken();
    }
    if (couldNotSpeak && hosted !== undefined) answerTrouble(new Error(evt.detail ?? "A sentence could not be spoken."));
    if (evt.type === "spoke") writeProgress(ctx, `[AI] (${String(evt.ttsLatencyMs ?? 0)}ms TTS) ${evt.text ?? ""}\n`);
    else if (evt.type === "heard") takeHeard(evt);
  };

  const bridge =
    line === undefined
      ? undefined
      : createBridgeVoice<TurnMark>({
          hosted: line.voice,
          send: params.send,
          onHeard: onEvent,
          onTrouble: (cause, mark) => {
            if (mark !== undefined) order.earsFailed();
            answerTrouble(cause, mark);
          },
          onFirstSound: (ms) => writeProgress(ctx, `[bluebox] First sound ${String(ms)} ms after their last word\n`),
        });

  return {
    bridge,
    failure: () => failure,
    hasBegun: () => order.opening() === "is-over",
    say: order.say,
    pickedUp: () => {
      isPickedUp = true;
      line?.pickedUp();
      quietSince = performance.now() - Call.quietSecondsAtFirst("MacContinuity") * 1000;
    },
    move: () => {
      if (line?.isKept() !== true) lookAtTheOpening();
    },
    take: (evt: DuplexEvent) => {
      if (line?.take(evt) === true) return;
      if (evt.type === "sounding") order.take(evt);
      if (evt.type !== "utterance") {
        if (bridge?.take(evt) !== true) onEvent(evt);
        return;
      }
      const mark = { isAnswered: first.asks && order.opening() !== "is-over", turn: beginTurn() };
      if (isPickedUp && (evt.audioMs ?? 0) >= SHORTEST_WORDS_MS && evt.quietMs !== 0) {
        theyHaveTalked = true;
        lookAtTheOpening();
      }
      if (!mark.isAnswered) void askForAMoment(performance.now());
      order.theyStopped();
      bridge?.take(evt, mark);
    },
  };
}

async function runLiveDuplexSession(params: {
  readonly store: BlueboxStoreHandle;
  readonly options: LiveCallCliOptions;
  readonly ctx: CliContext;
  readonly destination: string;
  readonly matchedContact?: string;
  readonly brain: DiscoveredBrain;
  readonly hosted: HostedCall | undefined;
  readonly relayHub: CallerRelay;
  readonly first: FirstWords;
  readonly pythonBin: string;
  readonly duplexScript: string;
  readonly audioTapBin: string;
  readonly audioRouteBin: string;
  readonly phoneUi: PhoneUi;
  readonly approvals: ApprovalDesk;
  readonly approval: PersonApproval;
}): Promise<CommandResult> {
  const { store, options, ctx, destination, matchedContact, brain, hosted, phoneUi } = params;
  const callId = options.prepared?.callId ?? `call-live-${String(Date.now())}`;
  const voiceId = hosted?.voiceId ?? (options.voiceId || DEFAULT_VOICE_ID);
  const route = audioRouteHelper(params.audioRouteBin);
  const prevRoute = await readAudioRoute(route);
  const line = newMacLine({ store, callId, phoneUi, warn: (text) => ctx.io.writeErr(text) });

  const lifecycle = await acquireLiveCallLifecycle({
    store,
    callId,
    destination,
    voiceId,
    objective: options.objective,
    outputDevice: options.outputDevice,
    prevRoute,
  });
  if (!lifecycle.ok) {
    return lifecycle.result;
  }

  const microphone = borrowMicrophone(ctx, route, prevRoute, options.outputDevice);
  let shuttingDown = false;
  let placed = false;
  let refused = false;
  let pickedUp = false;
  let stoppedBy = "";
  let overOutcome = "completed";
  let ending: Promise<void> | undefined;
  let duplex: ReturnType<typeof spawn> | null = null;
  let bridge: BridgeVoice<TurnMark> | undefined;
  let conversation: ReturnType<typeof holdMacConversation> | undefined;
  let nobodyPressed = false;
  let rl: ReturnType<typeof createInterface> | undefined;

  const shutdown = (reason: string): Promise<void> => {
    ending ??= (async () => {
      shuttingDown = true;
      writeProgress(ctx, `[bluebox] Stopping live call (${reason})...\n`);
      hosted?.close();
      await Promise.all([silenceVoice(duplex), placed ? closeMacLine(line) : undefined]);
      await microphone.giveBack();
    })();
    return ending;
  };

  const onSignal = (name: NodeJS.Signals) => {
    if (name === "SIGINT" && line.askedForHand) void askWhetherEndedByHand(line, params.approvals, destination);
    void shutdown("signal");
  };
  for (const name of STOP_SIGNALS) process.on(name, onSignal);
  const stopsAtStart = store.lastStop();
  const stopAsked = () => shuttingDown || store.lastStop() !== stopsAtStart || isMarkedToStop(line);
  const hangUpAfterGoodbye = () => void shutdown("goodbye");
  const speech = createMacSpeech({ store, callId, voiceId, voice: () => duplex, bridge: () => bridge, hangUp: hangUpAfterGoodbye });
  const { goodbye, turnCount } = speech;
  const stopWatching = watchCallStop(store, () => callId, (signal) => {
    if (!shuttingDown || overOutcome !== NO_PHONE_OUTCOME) stoppedBy = signal.reason;
    line.hungUpByHand ||= signal.hungUpByHand;
    void shutdown(signal.reason);
  }, {
    sayGoodbye: () => {
      if (shuttingDown || goodbye.isSaid()) return;
      writeProgress(ctx, `[bluebox] ${TOO_LONG_MESSAGE}\n`);
      overOutcome = TOO_LONG_OUTCOME;
      if (conversation?.hasBegun() === true) conversation.say(TOO_LONG_GOODBYE);
      goodbye.say();
    },
    hangUp: hangUpAfterGoodbye,
  });

  try {
    await microphone.take();
    const targetLabel = matchedContact ? `${matchedContact} (${destination})` : destination;
    writeProgress(
      ctx,
      `[bluebox] Live call ${callId} -> ${targetLabel} [brain=${brain.label}, voice=${voiceId}, silent=${String(!options.audibleTap)}]\n`,
    );

    const duplexArgs = buildLiveDuplexArgs({
      duplexScript: params.duplexScript,
      options,
      audioTapBin: params.audioTapBin,
      voiceId,
      callId,
      isBridge: hosted !== undefined,
    });

    duplex = spawn(params.pythonBin, duplexArgs, { stdio: ["pipe", "pipe", "pipe"], env: envForTheBridge(options.dataDir) });
    duplex.stdin?.on("error", () => undefined);
    if (shuttingDown) void silenceVoice(duplex);

    const duplexExitPromise = untilVoiceEnds(duplex, ctx);

    if (!shuttingDown) {
      await Effect.runPromise(store.markAudioLeaseNeedsHangup(callId));
      const approvedCall = { destination, text: options.objective, mode: "MacContinuity" } as const;
      if (takeApprovalToDial(params.approval, approvedCall)) {
        placed = true;
        openTelUri(line, destination, (detail) => {
          if (line.neverOpened) overOutcome = NO_PHONE_OUTCOME;
          void shutdown(`the call could not be started: ${detail}`);
        });
        void line.opening.then(async () => {
          if (line.neverOpened) return;
          if (hosted?.isFree === true) await Effect.runPromise(store.noteOnCall(callId, MARK_AS_FREE).pipe(Effect.catch(() => Effect.void)));
          options.onPlaced?.(callId);
        });
        const heardTheCall = () => pickedUp || turnCount() > 0;
        void watchMacLine(line, {
          isOver: () => shuttingDown,
          mayPress: () => line.pressesLater && !stopAsked(),
          heardTheCall,
          onNobodyPressed: () => {
            nobodyPressed = true;
            stoppedBy = NOBODY_PRESSED_CALL;
            void shutdown(stoppedBy);
          },
          onGone: (wasReached) => {
            if (!goodbye.isSaid()) overOutcome = heardTheCall() ? THEY_HUNG_UP_OUTCOME : wasReached ? NOBODY_PICKED_UP_OUTCOME : NO_PHONE_OUTCOME;
            void shutdown(wasReached ? "the other side hung up" : NO_PHONE_OUTCOME);
          },
        });
      } else {
        refused = true;
        stoppedBy = "never dialed";
        void shutdown(stoppedBy);
      }
    }

    if (options.autoUi) await pressCallUnlessStopped(line, ctx, stopAsked);
    else if (placed) line.warn(`[bluebox] ${PRESS_CALL_MESSAGE}\n`);

    const talk = holdMacConversation({
      store,
      options,
      ctx,
      callId,
      brain,
      hosted,
      relayHub: params.relayHub,
      first: params.first,
      speech,
      isOver: () => shuttingDown,
      send: (message) => writeToVoice(duplex, message),
      onEnding: (outcome) => {
        overOutcome = outcome;
      },
      stopNow: (why) => {
        stoppedBy = why;
        void shutdown(why);
      },
    });
    ({ bridge } = talk);
    conversation = talk;
    void beginAfterPickUp({
      route,
      isOver: () => shuttingDown,
      hasBegun: talk.hasBegun,
      onPickedUp: () => {
        pickedUp = true;
        talk.pickedUp();
      },
      move: talk.move,
    });

    duplex.stderr?.on("data", (chunk: Buffer) => {
      ctx.io.writeErr(`[duplex] ${chunk.toString("utf8")}`);
    });

    if (duplex.stdout) {
      rl = createInterface({ input: duplex.stdout });
      rl.on("line", (line) => {
        let evt: DuplexEvent;
        try {
          evt = JSON.parse(line) as DuplexEvent;
        } catch {
          return;
        }
        talk.take(evt);
      });
    }

    await duplexExitPromise;
    await shutdown("the voice stopped");
    if (talk.failure() !== "" || microphone.problem() !== "") {
      return { ok: false, exitCode: 1, message: [talk.failure(), microphone.problem()].filter(Boolean).join(" ") };
    }

    if (refused) {
      return { ok: false, exitCode: 1, message: NOT_APPROVED_MESSAGE, data: { reason: "person_required" } };
    }
    if (nobodyPressed) {
      return { ok: false, exitCode: 1, message: NOT_PRESSED_MESSAGE, data: { reason: "call_not_pressed", callId } };
    }
    if (overOutcome === NO_PHONE_OUTCOME && stoppedBy === "") {
      return { ok: false, exitCode: 1, message: NO_PHONE_MESSAGE, data: { reason: "no_phone", callId } };
    }
    return {
      ok: true,
      data: {
        callId,
        destination,
        matchedContact: matchedContact ?? null,
        brain,
        turns: turnCount(),
      },
      lines: [`Live call ${callId} ${stoppedBy === "" ? "finished (" : `stopped (${stoppedBy}, `}${String(turnCount())} turns).`],
    };
  } finally {
    await shutdown("ended");
    stopWatching();
    rl?.close();
    for (const name of STOP_SIGNALS) process.off(name, onSignal);
    if (hosted !== undefined && turnCount() > 0) await announceNote(store, callId);
    if (placed && overOutcome !== NO_PHONE_OUTCOME && (line.endSeen || pickedUp || turnCount() > 0)) await noteCalled(store, destination);
    await releaseLiveCallLifecycle({
      store,
      callId,
      destination,
      voiceId,
      objective: options.objective,
      turnCount: turnCount(),
      stoppedBy,
      overOutcome,
      microphoneProblem: microphone.problem(),
    });
    await microphone.waitForHeadset();
  }
}

function refuseToCall(cause: unknown): CommandResult {
  if (cause instanceof RefusedTask) return { ok: false, exitCode: 1, message: cause.message, data: { reason: "refused_task" } };
  return {
    ok: false,
    exitCode: 1,
    message: `${cause instanceof HostedTrouble && cause.code === "NO_KEY" ? "" : "Nobody was called. "}${toErrorMessage(cause)}`,
    data: { reason: cause instanceof HostedTrouble ? cause.code : "failed" },
  };
}

class RefusedTask extends Error {
  readonly taskKind: Policy.TaskKind;

  constructor(taskKind: Policy.TaskKind, message: string) {
    super(message);
    this.taskKind = taskKind;
  }
}

// spec/policy/index.md, "Story: Press Go, and Bluebox calls / What Bluebox does not do is refused in one place, on every way in"
async function refuseWhatTheBrainRefuses(engines: HostedEngines, { objective, isJudged = false }: Pick<LiveCallCliOptions, "objective" | "isJudged">): Promise<void> {
  if (isJudged || objective === GENERAL_CALL_TASK) return;
  const taskKind = await taskAsTheBrainReadsIt(engines, taskAlone(objective));
  const refused = whyThisTaskIsRefused(taskKind);
  if (refused !== undefined) throw new RefusedTask(taskKind, refused);
}

async function writeFirstWords(engines: HostedEngines, callerName: string, options: Pick<LiveCallCliOptions, "objective" | "isJudged" | "first">): Promise<FirstWords> {
  const { objective, first } = options;
  const write = () => {
    if (first !== undefined) return onlyIfTheBrainAnswers(engines, first);
    return objective === GENERAL_CALL_TASK ? onlyIfTheBrainAnswers(engines, openWith(callerName, "How are you today?")) : askInOneBreath(engines, callerName, taskAlone(objective));
  };
  const [words] = await Promise.all([write(), refuseWhatTheBrainRefuses(engines, options)]);
  return words;
}

async function findCallerName(options: LiveCallCliOptions): Promise<{ readonly name: string; readonly isNew: boolean; readonly problem: string }> {
  if (options.callerName !== undefined) {
    const name = cleanCallerName(options.callerName);
    return { name, isNew: name !== readCallerName(options.dataDir), problem: name === "" ? NOT_A_NAME_MESSAGE : "" };
  }
  const known = nameInTask(options.objective) || readCallerName(options.dataDir);
  if (known !== "" || options.askForName === undefined) return { name: known, isNew: false, problem: known === "" ? NO_NAME_MESSAGE : "" };
  const name = cleanCallerName(await options.askForName());
  return { name, isNew: name !== "", problem: name === "" ? NOT_A_NAME_MESSAGE : "" };
}

async function tryWithoutCalling(params: {
  readonly options: LiveCallCliOptions;
  readonly engines: ReturnType<typeof chooseEngines>;
  readonly brain: DiscoveredBrain;
  readonly destination: string;
  readonly matchedContact: string | undefined;
  readonly callerName: string;
  readonly resolvedMode: "MacContinuity" | "Carrier";
  readonly sipConfigured: boolean;
  readonly asksFirst: boolean;
}): Promise<CommandResult> {
  const { options, engines, brain, resolvedMode, asksFirst, callerName } = params;
  const task = taskAlone(options.objective);
  let first = sayOnlyWhoItIs(callerName);
  let sampleReply: { readonly spoken: string; readonly endCall: boolean; readonly latencyMs: number } | undefined;
  let voiceId = options.voiceId || DEFAULT_VOICE_ID;
  const hello = [{ role: "user", content: "Hello?" }] as const;
  if (engines.source === "HostedEngines") {
    const service = connectHosted(engines.access);
    try {
      voiceId = pickVoice(await service.voices(), options.voiceId, readPickedVoice(options.dataDir)).id;
      first = await writeFirstWords(service, callerName, options);
      sampleReply = await answerInSentences(service, first, callPrompt(first, task), hello, () => undefined);
    } catch (cause: unknown) {
      return refuseToCall(cause);
    } finally {
      service.close();
    }
  } else if (brain.kind !== "chat-relay") {
    sampleReply = await generateBrainReply(brain, callPrompt(first, task), hello, 42);
  }
  return {
    ok: true,
    data: {
      dryRun: true,
      mode: resolvedMode,
      sipConfigured: params.sipConfigured,
      destination: params.destination,
      matchedContact: params.matchedContact ?? null,
      voiceId,
      policyAllowed: true,
      asksFirst,
      brain,
      phoneUiBinExists: fs.existsSync(resolvePhoneUiBin(options.dataDir)),
      firstWords: first.words,
      sampleReply: sampleReply ?? null,
    },
    lines: [
      `Dry-run ready [${resolvedMode}] -> ${params.matchedContact ? `${params.matchedContact} (${params.destination})` : params.destination}`,
      asksFirst ? "  Before the call this Mac asks you with Touch ID or password" : "  Nothing is asked before the call",
      `  Voice:  ${voiceId}`,
      `  Brain:  ${brain.label} (${brain.model})`,
      `  First words: "${first.words}"`,
      ...(sampleReply ? [`  Sample (${String(sampleReply.latencyMs)}ms): "${sampleReply.spoken}"`] : []),
    ],
  };
}

export async function runLiveCallCommand(
  store: BlueboxStoreHandle,
  options: LiveCallCliOptions,
  ctx: CliContext,
): Promise<CommandResult> {
  if (options.to.trim() === "") {
    return {
      ok: false,
      exitCode: 2,
      message: 'Usage: pnpm bluebox call live --to "<number-or-contact>" [--voice <id>] [--objective <text>] [--dry-run] [--auto-ui]   or: pnpm bluebox call live --id <prepared call>',
    };
  }

  const resolved = await resolveDestinationOrContact(options.to);
  if (!resolved.ok) {
    return { ok: false, exitCode: 2, message: resolved.message };
  }

  const sipHost = options.sipHost ?? process.env.BLUEBOX_SIP_HOST;
  const sipUser = options.sipUser ?? process.env.BLUEBOX_SIP_USER ?? "";
  const sipPassword = options.sipPassword ?? process.env.BLUEBOX_SIP_PASSWORD ?? "";
  const sipFrom = options.sipFrom ?? process.env.BLUEBOX_SIP_FROM ?? sipUser;
  const resolvedMode: "MacContinuity" | "Carrier" = options.mode ?? (sipHost ? "Carrier" : "MacContinuity");

  const { startedAfterStop = store.lastStop(), startedBy = "ThePerson" } = options;
  const never = await whyNobodyMayCall(store, resolved.destination, taskInWords(options.objective), startedBy);
  if (never !== undefined) {
    return {
      ok: false,
      exitCode: 1,
      message: never.detail,
      data: {
        reason: never.why,
        dryRun: options.dryRun,
        mode: resolvedMode,
        destination: resolved.destination,
        matchedContact: resolved.matchedContact ?? null,
        policyAllowed: false,
      },
    };
  }

  const refuse = async (cause: unknown): Promise<CommandResult> => {
    if (cause instanceof RefusedTask) await whyNobodyMayCall(store, resolved.destination, cause.taskKind, startedBy);
    return refuseToCall(cause);
  };

  let engines: ReturnType<typeof chooseEngines>;
  try {
    engines = chooseEngines(options.dataDir, options.local === true);
  } catch (cause: unknown) {
    return refuseToCall(cause);
  }
  const isLocal = engines.source === "LocalEngines";
  const brain: DiscoveredBrain =
    engines.source === "HostedEngines"
      ? describeHostedBrain(engines.access.address)
      : (
          await discoverLiveBrain({
            ...(options.llmUrl ? { explicitUrl: options.llmUrl } : {}),
            ...(options.llmModel ? { explicitModel: options.llmModel } : {}),
          })
        ).selected;

  const caller = await findCallerName(options);
  if (caller.problem !== "") {
    return { ok: false, exitCode: 1, message: caller.problem, data: { reason: "no_name" } };
  }
  const callerName = caller.name;
  if (caller.isNew) saveCallerName(options.dataDir, callerName);
  const env = inspectVoiceEnvironment(options.dataDir);

  if (options.dryRun) {
    return tryWithoutCalling({
      options,
      engines,
      brain,
      destination: resolved.destination,
      matchedContact: resolved.matchedContact,
      callerName,
      resolvedMode,
      sipConfigured: Boolean(sipHost && sipUser),
      asksFirst: (await Effect.runPromise(store.policyMachine.get())).asksFirst,
    });
  }

  const relayHub = connectToRelay(options.dataDir);
  if (brain.kind === "chat-relay" && (await Effect.runPromise(relayHub.activeAgentCount())) === 0) {
    return {
      ok: false,
      exitCode: 1,
      message:
        'Nobody could answer on this call. Start a language model ("pnpm bluebox brain start", Ollama, LM Studio or ElizaOS), pass --llm-url, or keep "pnpm bluebox serve" running and let your agent wait in call_relay_poll first.',
    };
  }

  const there = timeThere([{ name: resolved.matchedContact ?? resolved.destination, number: resolved.destination }], Date.now()).words;
  if (there !== "") writeProgress(ctx, `[bluebox] ${there}\n`);

  const pickedVoice = [
    ...(options.prepared !== undefined || options.voiceId !== DEFAULT_VOICE_ID ? [`voice ${options.voiceId}`] : []),
    ...(caller.isNew ? [`the name ${callerName}`] : []),
  ];
  const pickedService = isLocal || brain.baseUrl === CLOUD_ADDRESS ? [] : [`hosted service ${brain.baseUrl}`];
  const openHosted = () =>
    openHostedCall({
      dataDir: options.dataDir,
      voiceId: options.voiceId,
      callerName,
      begin: (service) => writeFirstWords(service, callerName, options),
      goodbyes: [TOO_LONG_GOODBYE, HOLD_GOODBYE, MESSAGE_GOODBYE],
    });

  if (resolvedMode === "Carrier") {
    if (!sipHost || !sipUser) {
      return {
        ok: false,
        exitCode: 2,
        message: "Carrier SIP mode requires --sip-host / BLUEBOX_SIP_HOST and --sip-user / BLUEBOX_SIP_USER (and BLUEBOX_SIP_PASSWORD).",
      };
    }
    const { prepared } = options;
    const voiceClient = createCliVoiceClient({ dataDir: options.dataDir, local: isLocal });
    let hosted: HostedCall | undefined;
    if (!isLocal) {
      try {
        hosted = await openHosted();
      } catch (cause: unknown) {
        return refuse(cause);
      }
    }
    const sipRes = await dialSipCall({
      store,
      voiceClient,
      ...(hosted ? { hosted } : {}),
      relayHub,
      callerName,
      ...(options.onPlaced ? { onPlaced: options.onPlaced } : {}),
      sipHost,
      ...(options.sipPort ? { sipPort: options.sipPort } : {}),
      sipUser,
      sipPassword,
      fromNumber: sipFrom,
      toNumber: resolved.destination,
      voiceId: hosted?.voiceId ?? (options.voiceId || DEFAULT_VOICE_ID),
      objective: options.objective,
      ...(hosted === undefined ? {} : { holdMinutes: options.holdMinutes ?? 0 }),
      approvals: approvalDeskOf(ctx, store),
      startedAfterStop,
      picked: [
        ...(options.sipHost ? [`phone company ${options.sipHost}`] : []),
        ...(options.sipUser ? [`phone account ${options.sipUser}`] : []),
        ...(options.sipFrom ? [`caller number ${options.sipFrom}`] : []),
        ...pickedService,
        ...pickedVoice,
      ],
      ...(prepared ? { unchanged: prepared.unchanged, claim: (placedAs: string) => claimPreparedCall(store, prepared, placedAs) } : {}),
      ...(options.llmUrl ? { llmUrl: options.llmUrl } : {}),
      ...(options.llmModel ? { llmModel: options.llmModel } : {}),
      onEvent: (line) => writeProgress(ctx, `${line}\n`),
    }).finally(() => hosted?.close());
    if (!sipRes.ok) {
      return { ok: false, exitCode: 1, message: sipRes.message };
    }
    return {
      ok: true,
      data: {
        mode: "Carrier",
        callId: sipRes.callId,
        destination: resolved.destination,
        turns: sipRes.turns,
      },
      lines: [
        `Carrier SIP call ${sipRes.callId} ${sipRes.stoppedBy ? `stopped (${sipRes.stoppedBy}` : "finished ("}${sipRes.stoppedBy ? ", " : ""}${String(sipRes.turns)} turns).`,
      ],
    };
  }

  if (process.platform !== "darwin") {
    return { ok: false, exitCode: 1, message: "Mac Continuity live calling requires macOS." };
  }

  const pythonBin = process.env.BLUEBOX_VOICE_PYTHON ?? env.venvPython;
  if (!fs.existsSync(pythonBin) || !fs.existsSync(env.duplexScript) || !fs.existsSync(env.audioRouteBin)) {
    return {
      ok: false,
      exitCode: 1,
      message: SOUND_BRIDGE_MISSING,
    };
  }

  const phoneUi: PhoneUi = (args) => runBlueboxHelper(options.dataDir, [...args, "--number", resolved.destination]);
  const couldNotEnd = await Effect.runPromise(whyMacLineCouldNotEnd(phoneUi));
  if (couldNotEnd !== undefined) {
    return { ok: false, exitCode: 1, message: couldNotEnd, data: { reason: "cannot_hang_up" } };
  }
  const busy = await whyMicrophoneIsBusy(store, audioRouteHelper(env.audioRouteBin), options.outputDevice);
  if (busy !== undefined) {
    return { ok: false, exitCode: 1, message: busy, data: { reason: "audio_lease_busy" } };
  }
  let hosted: HostedCall | undefined;
  if (!isLocal) {
    try {
      hosted = await openHosted();
    } catch (cause: unknown) {
      return refuse(cause);
    }
  }
  const brainWasPicked = isLocal && chosenBrainUrl(options.llmUrl) !== undefined;
  const subject: ApprovalSubject = {
    action: "call",
    destination: resolved.destination,
    text: options.objective,
    mode: "MacContinuity",
    startedBy,
    startedAfterStop,
    picked: [
      ...(brainWasPicked ? [`language model ${brain.baseUrl}`] : []),
      ...(!isLocal || options.blueboxUrl === DEFAULT_BLUEBOX_URL ? [] : [`voice server ${options.blueboxUrl}`]),
      ...pickedService,
      ...pickedVoice,
    ],
  };
  const approvals = approvalDeskOf(ctx, store);
  const decision = await approveLiveDial(store, approvals, subject, options.prepared?.unchanged);
  if (!decision.allowed) {
    hosted?.close();
    return { ok: false, exitCode: 1, message: decision.detail, data: { reason: decision.why } };
  }

  return runLiveDuplexSession({
    store,
    options,
    ctx,
    destination: resolved.destination,
    ...(resolved.matchedContact ? { matchedContact: resolved.matchedContact } : {}),
    brain,
    hosted,
    relayHub,
    first: hosted?.first ?? sayOnlyWhoItIs(callerName),
    pythonBin,
    duplexScript: env.duplexScript,
    audioTapBin: env.audioTapBin,
    audioRouteBin: env.audioRouteBin,
    phoneUi,
    approvals,
    approval: decision.approval,
  }).finally(() => hosted?.close());
}
