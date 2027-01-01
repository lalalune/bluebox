// spec/console/calls.md, "Story: Get Bluebox ready to call"
import { useState, type ReactNode } from "react";
import { PressButton, Problem } from "../cloud/parts.tsx";
import { PlayButton } from "../cloud/PlayButton.tsx";
import { useWork } from "../cloud/state.ts";
import { playSound } from "../voice/speaker.ts";
import { makeTest } from "./home-api.ts";
import { NewTab, Numbered } from "./parts.tsx";
import { SITE, accountTrouble, type AccountTrouble } from "./words.ts";

const SOUND_TIPS = [
  "Turn up the sound of your Mac.",
  "Take off your headphones, or put them on.",
  "Click the sound sign at the top of your screen. Are your speakers chosen there?",
  "Press “Play it again”.",
] as const;

export function WriteToUs() {
  return (
    <p className="text-muted-foreground">
      Still stuck? Write to us. You find our address under “Help” at the bottom of{" "}
      <a href={`https://${SITE}`} target="_blank" rel="noopener noreferrer">
        {SITE}
      </a>
      .
    </p>
  );
}

export function SoundTips() {
  return (
    <div role="status" className="flex flex-col gap-3 rounded-lg bg-muted p-4">
      <p className="font-semibold">Try this:</p>
      <Numbered lines={SOUND_TIPS} />
      <WriteToUs />
    </div>
  );
}

function soundAddress(base64: string): string {
  return URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type: "audio/wav" }));
}

export function TestCall({ children }: { readonly children: (heardNothing: () => void) => ReactNode }) {
  const work = useWork();
  const [sound, setSound] = useState<{ readonly said: string; readonly address: string }>();
  const [trouble, setTrouble] = useState<AccountTrouble>();
  const [heardNothing, setHeardNothing] = useState(false);
  const test = () =>
    work.attempt(async () => {
      setTrouble(undefined);
      const answer = await makeTest();
      if (!answer.ok) {
        const why = accountTrouble(answer.error);
        setTrouble(why);
        return `The test did not work. ${why.title}. ${why.words}`;
      }
      const address = soundAddress(answer.gives.sound);
      setSound({ said: answer.gives.said, address });
      await playSound("test", address);
      return "";
    });
  if (sound === undefined) {
    return (
      <>
        <PressButton strong={trouble?.go === undefined || trouble.go === null} size="lg" busy={work.busy} onPress={test}>
          {work.busy ? "One moment…" : trouble === undefined ? "Play the test" : "Try the test again"}
        </PressButton>
        <Problem message={work.problem} />
        {trouble === undefined || trouble.go === null ? null : (
          <NewTab href={trouble.go.href} strong>
            {trouble.go.name}
          </NewTab>
        )}
      </>
    );
  }
  return (
    <>
      <p className="rounded-lg bg-muted p-4 text-lg">“{sound.said}”</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {children(() => setHeardNothing(true))}
        <PlayButton what="test" play="Play it again" onPress={() => void playSound("test", sound.address)} />
      </div>
      {heardNothing ? <SoundTips /> : null}
    </>
  );
}
