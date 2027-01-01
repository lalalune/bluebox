// spec/call/quick.md, "Story: Answer at once, and only when they are done"
import { Duration, Effect } from "effect";
import { answerWhetherItIsAnAi, callPrompt, onlyTrueText, withoutSayingItAgain, type FirstWords } from "./first-words.ts";
import { onlyWords, promptAfter } from "./hold/attach.ts";
import { ONE_MOMENT, SAY_AGAIN, SORRY_GOODBYE, SOUND_RATE, type HostedCall } from "./hosted-call.ts";
import type { Mouth } from "./live-speaker.ts";
import { createLiveTalk, type LiveTalk, type LiveTalkHost, type ShortLines } from "./live-talk.ts";

const TICK_MS = 50;
const BYTES_A_MESSAGE = 9_600;
const MOST_TURNS_FOR_THE_BRAIN = 12;
const LIVE = "live-";

export const LINES_OF_A_TALK: ShortLines = {
  moment: ONE_MOMENT,
  stillThere: "Are you still there?",
  isItSettled: "Is that all set then?",
  goodbye: "Thank you. Goodbye.",
  sayAgain: SAY_AGAIN,
  sorryGoodbye: SORRY_GOODBYE,
};

export interface AgentAnswer {
  readonly spoken: string;
  readonly endCall: boolean;
}

export interface LiveCallHost extends Pick<LiveTalkHost, "theySaid" | "weSaid" | "wordsAfterTrouble" | "answered" | "hangUp" | "tell"> {
  readonly hosted: Pick<HostedCall, "answer" | "say">;
  readonly first: FirstWords;
  readonly task: string;
  readonly lineRate: number;
  readonly send: (message: Readonly<Record<string, unknown>>) => void;
  readonly hasAnAgent: () => boolean;
  readonly askAgent: (heard: string) => Promise<AgentAnswer | undefined>;
}

export function isLiveSpeech(id: string | undefined): boolean {
  return id?.startsWith(LIVE) === true;
}

function mouthOverTheBridge(send: LiveCallHost["send"]): Mouth {
  let count = 0;
  return {
    announce: (text) => {
      count += 1;
      const id = `${LIVE}${String(count)}`;
      send({ type: "speak", id, text, rate: SOUND_RATE });
      return id;
    },
    sound: (id, pcm) => {
      for (let at = 0; at < pcm.byteLength; at += BYTES_A_MESSAGE) {
        send({ type: "sound", id, pcm: Buffer.from(pcm.subarray(at, at + BYTES_A_MESSAGE)).toString("base64") });
      }
    },
    end: (id) => send({ type: "said", id }),
    hush: () => send({ type: "hush" }),
  };
}

function answerWith({ askAgent, first, hosted, task }: LiveCallHost): LiveTalkHost["think"] {
  const prompt = callPrompt(first, task);
  return async ({ heard, hello, history, say, isDropped }) => {
    const itIsAnAi = answerWhetherItIsAnAi(first, heard) || hello;
    if (itIsAnAi !== "") say(itIsAnAi);
    const agent = await askAgent(heard);
    if (isDropped()) return { endCall: false };
    if (agent !== undefined) {
      say(onlyTrueText(first, agent.spoken, SAY_AGAIN));
      return agent;
    }
    return hosted.answer(promptAfter(prompt, itIsAnAi, hello !== ""), history.slice(-MOST_TURNS_FOR_THE_BRAIN), (sentence) => {
      const words = onlyWords(sentence);
      say(itIsAnAi === "" ? words : withoutSayingItAgain(words));
    });
  };
}

async function keepTime(talk: LiveTalk): Promise<void> {
  while (!talk.isOver()) {
    talk.tick();
    await Effect.runPromise(Effect.sleep(Duration.millis(TICK_MS)));
  }
}

export function startLiveCall(call: LiveCallHost): LiveTalk {
  const talk = createLiveTalk({
    ...call,
    now: () => performance.now(),
    opening: { words: call.first.words, answersThem: call.first.asks },
    lines: LINES_OF_A_TALK,
    voiceRate: SOUND_RATE,
    makesDrafts: () => !call.hasAnAgent(),
    mouth: mouthOverTheBridge(call.send),
    think: answerWith(call),
    fetchSound: (words, onSound) => call.hosted.say(words, onSound),
  });
  void keepTime(talk);
  return talk;
}
