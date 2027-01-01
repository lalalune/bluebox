import path from "node:path";
import process from "node:process";

const [root, dataDir, callId, ownerPid] = process.argv.slice(2);
const { openBlueboxStore } = await import(path.join(root, "packages/phone/dist/src/index.js"));
const { Effect } = await import(path.join(root, "packages/phone/node_modules/effect/dist/index.js"));
const now = Date.now();
const store = await Effect.runPromise(openBlueboxStore({ dataDir, seedDefaultVoices: true }));
await Effect.runPromise(
  store.upsertCallRecord({
    callId,
    idempotencyKey: callId,
    destination: "+14155550123",
    voiceId: "nobody",
    mode: "MacContinuity",
    status: "CallLive",
    objective: "Nobody is called",
    systemPrompt: "",
    transport: "mac-continuity",
    remoteCallId: "",
    recordRequested: false,
    recordingConsent: "ConsentNone",
    recordingSaved: false,
    recordingPath: "",
    audioRouteLeased: false,
    needsHangup: false,
    turnCount: 0,
    outcome: "",
    metadataJson: JSON.stringify({ ownerPid: Number(ownerPid) }),
    createdAt: now,
    updatedAt: now,
  }),
);
await Effect.runPromise(store.close());
