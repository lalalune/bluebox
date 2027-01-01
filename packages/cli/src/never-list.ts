// spec/policy/index.md, "Story: Press Go, and Bluebox calls / Somebody who says never to call again is not called again"
import path from "node:path";
import { Policy, tryParseJsonRecord } from "@bluebox/core";
import type { ApprovalDesk, ApprovalSubject, BlueboxStoreHandle } from "@bluebox/phone";
import { readTextIfExists, writePrivateFile } from "@bluebox/voice";
import { Duration, Effect } from "effect";
import { connectHosted, readHostedAccess, type HostedAccess } from "./hosted.ts";

const TOLD_FILE = "never-told.json";

type Store = Pick<BlueboxStoreHandle, "dataDir" | "policyMachine">;

function accessOf(dataDir: string): HostedAccess | undefined {
  try {
    return readHostedAccess(dataDir);
  } catch {
    return undefined;
  }
}

async function send(access: HostedAccess, route: "/v1/numbers/ask" | "/v1/numbers/never", number: string): Promise<boolean | undefined> {
  const service = connectHosted(access, () => Policy.askEverybodyMillis);
  const asking = Effect.tryPromise(() => service.ask({ method: "POST", route, type: "application/json", body: JSON.stringify({ number }) }));
  return Effect.runPromise(
    asking.pipe(
      Effect.timeout(Duration.millis(Policy.askEverybodyMillis)),
      Effect.map(({ never }) => (typeof never === "boolean" ? never : undefined)),
      Effect.catch(() => Effect.succeed(undefined)),
      Effect.ensuring(Effect.sync(() => service.close())),
    ),
  );
}

function readTold(dataDir: string): readonly string[] {
  const { numbers } = tryParseJsonRecord(readTextIfExists(path.join(dataDir, TOLD_FILE)) ?? "") ?? {};
  return Array.isArray(numbers) ? numbers.filter((number): number is string => typeof number === "string") : [];
}

function noteTold(dataDir: string, number: string): void {
  const numbers = [...new Set([...readTold(dataDir), number])];
  writePrivateFile(path.join(dataDir, TOLD_FILE), `${JSON.stringify({ numbers })}\n`);
}

const ownList = async ({ policyMachine }: Store): Promise<readonly string[]> => (await Effect.runPromise(policyMachine.get())).neverAgain;

export async function tellWhoSaidNever(store: Store, access = accessOf(store.dataDir)): Promise<void> {
  if (access === undefined) return;
  const told = new Set(readTold(store.dataDir));
  for (const number of (await ownList(store)).filter((each) => !told.has(each))) {
    if ((await send(access, "/v1/numbers/never", number)) === undefined) return;
    noteTold(store.dataDir, number);
  }
}

async function askEverybodysList(store: Store, access: HostedAccess, number: string): Promise<void> {
  const answer = await send(access, "/v1/numbers/ask", number);
  const everybodys: Policy.EverybodysList = answer === undefined ? "NoAnswerCame" : answer ? "SaidNever" : "NothingKnown";
  if (!Policy.mayNotBeCalled(false, everybodys)) return;
  noteTold(store.dataDir, number);
  await Effect.runPromise(store.policyMachine.send({ type: "neverCallAgain", destination: number }).pipe(Effect.ignore));
}

function numbersIn(subject: ApprovalSubject): readonly string[] {
  if (subject.action === "wish") return (subject.places ?? []).map(({ number }) => number);
  return subject.action === "call" ? [subject.destination] : [];
}

async function lookBeforeCalling(store: Store, subject: ApprovalSubject): Promise<void> {
  const numbers = numbersIn(subject);
  const access = numbers.length === 0 ? undefined : accessOf(store.dataDir);
  if (access === undefined) return;
  const own = await ownList(store);
  await Promise.all(numbers.filter((number) => !own.includes(number)).map((number) => askEverybodysList(store, access, number)));
}

export function askingEverybody(store: Store, desk: ApprovalDesk): ApprovalDesk {
  return {
    request: (subject) =>
      Effect.promise(() => lookBeforeCalling(store, subject).catch(() => undefined)).pipe(Effect.flatMap(() => desk.request(subject))),
  };
}
