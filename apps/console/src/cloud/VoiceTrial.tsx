// spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"
import { CLOUD_VOICE_CONSENT, type DemoAnswerView } from "@bluebox/core";
import { Button } from "@repo/ui";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { sayInDemo, startDemo } from "./client.ts";
import { startTake, type Take } from "./mic.ts";
import { Loud, Note, Stage, type PhoneDoes } from "./Stage.tsx";

interface Trial {
  readonly id: string;
  readonly over: boolean;
  readonly secondsLeft: number;
  readonly hello: { readonly said: string; readonly sound: string };
  readonly turns: readonly DemoAnswerView[];
}

function Bubble({ mine = false, children }: { readonly mine?: boolean; readonly children: ReactNode }) {
  return (
    <p data-part={mine ? "mine" : "theirs"} className="max-w-[90%] rounded-xl px-4 py-2 text-base leading-snug font-semibold text-pretty">
      {children}
    </p>
  );
}

export function VoiceTrial({ signUp }: { readonly signUp: ReactNode }) {
  const takeRef = useRef<Take | null>(null);
  const [busy, start] = useTransition();
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState("");
  const [trial, setTrial] = useState<Trial | null>(null);
  const last = trial === null ? undefined : (trial.turns.at(-1) ?? trial.hello);
  const [speaking, setSpeaking] = useState(false);
  const phone: PhoneDoes = busy ? "ring" : listening ? "hear" : speaking ? "talk" : "rest";

  const press = async (): Promise<void> => {
    setProblem("");
    if (takeRef.current === null) {
      try {
        takeRef.current = await startTake();
        setListening(true);
      } catch {
        setProblem("Bluebox cannot hear you. Allow the microphone, then press again.");
      }
      return;
    }
    const clip = await takeRef.current.stop();
    takeRef.current = null;
    setListening(false);
    if (trial === null) {
      const made = await startDemo(clip);
      if (!made.ok) {
        setProblem(made.refusal.message);
        return;
      }
      setTrial({ id: made.gives.id, over: false, secondsLeft: made.gives.secondsLeft, hello: { said: made.gives.said, sound: made.gives.sound }, turns: [] });
      return;
    }
    const answer = await sayInDemo(trial.id, clip);
    if (answer.ok) {
      setTrial({ ...trial, over: answer.gives.secondsLeft <= 0, secondsLeft: answer.gives.secondsLeft, turns: [...trial.turns, answer.gives] });
    } else if (answer.refusal.error === "DEMO_OVER") {
      setTrial({ ...trial, over: true, secondsLeft: 0 });
    } else {
      setProblem(answer.refusal.message);
    }
  };

  return (
    <Stage phone={phone}>
    <section aria-label="Try your own voice" className="relative z-[3] flex w-full max-w-xl flex-col items-center gap-6">
      {trial === null ? (
        <>
          <Loud>Clone your voice.</Loud>
          <Note>Read this aloud. Then keep talking for ten seconds. Anything works. Then you call yourself.</Note>
          <p className="text-3xl leading-tight font-bold text-balance sm:text-4xl">“{CLOUD_VOICE_CONSENT}”</p>
        </>
      ) : (
        <>
          {trial.over ? <Loud>That was your voice.</Loud> : null}
          {trial.over || last === undefined ? null : (
            <h1 key={`said-${String(trial.turns.length)}`} data-loud="said" aria-live="polite">
              {last.said}
            </h1>
          )}
          {last === undefined ? null : <audio key={`sound-${String(trial.turns.length)}`} autoPlay onPlay={() => setSpeaking(true)} onEnded={() => setSpeaking(false)} onPause={() => setSpeaking(false)} aria-label="Your copy speaking" src={`data:audio/wav;base64,${last.sound}`} className="hidden" />}
          <div role="log" aria-label="You and your copy" className="flex flex-col gap-2">
            {trial.turns.map((turn, at) => (
              <div key={`${String(at)}-${turn.heard}`} className="contents">
                <Bubble mine>{turn.heard}</Bubble>
                {trial.over || at < trial.turns.length - 1 ? <Bubble>{turn.said}</Bubble> : null}
              </div>
            ))}
          </div>
        </>
      )}
      {trial?.over === true ? (
        <>
          <Note>Now give it a job. Sign up, and it makes the calls you keep putting off. Your first call is free.</Note>
          {signUp}
        </>
      ) : trial === null ? (
        <Button
          type="button"
          size="lg"
          variant="primary"
          data-story='spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"'
          data-quint="mayStartDemo"
          loading={busy}
          onClick={() => start(press)}
          data-part="go"
        >
          {listening ? "Stop and copy my voice" : "Record"}
        </Button>
      ) : (
        <Button
          type="button"
          size="lg"
          variant="primary"
          data-story='spec/core/plans.md, "Story: Talk to a copy of my own voice before I sign up"'
          data-quint="mayAnswerInDemo"
          loading={busy}
          onClick={() => start(press)}
          data-part="go"
        >
          {listening ? "Send" : "Talk"}
        </Button>
      )}
      {problem === "" ? null : (
        <p role="alert" data-part="alarm" className="rounded-xl px-4 py-3 text-lg font-bold">
          {problem}
        </p>
      )}
      <p data-part="quiet" className="text-base font-semibold">
        {trial === null ? "Two minutes, free, no account. The copy is deleted afterwards." : trial.over ? "The trial copy of your voice is deleted." : `About ${String(trial.secondsLeft)} seconds left.`}
      </p>
    </section>
    </Stage>
  );
}

export default function VoiceTrialPage() {
  return (
    <VoiceTrial
      signUp={
        <a href="/sign-in?next=/voice" data-part="go" className="inline-flex items-center">
          Sign up
        </a>
      }
    />
  );
}
