// spec/core/home.md, "Story: Pick who speaks for me and see what I have left / The picked voice speaks while it is there, and there is always one that speaks if there is any"; spec/cloud/voices.md, "Story: Speak with my own copied voice / Only the person and their own Mac look after the voices, and no agent ever makes one"; spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key / Everything that speaks, listens or thinks is hosted, and nothing local steps in for it"
import { CLOUD_LIMITS, type ConsoleSnapshot } from "@bluebox/core";
import { Alert, Button, Card, CardTitle, Input, Label, cn, focusRing } from "@repo/ui";
import { useState, type FormEvent } from "react";
import { PlayButton } from "../cloud/PlayButton.tsx";
import { AskTwice } from "../cloud/parts.tsx";
import { useWork } from "../cloud/state.ts";
import { START_LINE } from "../commands.ts";
import { useResource } from "../resource.ts";
import { forgetRecording, readFile, recording, startRecording, stopRecording, type Hint, type Ready, type Trouble } from "../voice/recorder.ts";
import { playSound, stopSound } from "../voice/speaker.ts";
import { useStore } from "../voice/store.ts";
import type { ConsoleActions, VoiceAuditionState } from "../useConsole.ts";
import { CopyButton } from "./CopyButton.tsx";
import { VoiceLabPanel } from "./VoiceLabPanel.tsx";
import {
  accountVoices,
  chooseVoice,
  deleteVoice,
  makeVoice,
  readingText,
  renameVoice,
  runsLocalEngines,
  soundOf,
  type AccountVoice,
  type AccountVoices,
  type ReadingText,
} from "./accountVoices.ts";

export const LOCAL_LINE = `${START_LINE} --local --spawn-voice`;

const HINTS: Readonly<Record<Hint, string>> = {
  waking: "One moment. Your microphone is starting.",
  start: "We are listening. Start reading.",
  good: "Sounds good",
  louder: "A little louder, please",
  noisy: "It's noisy here. Try a quieter spot.",
  ending: "Nearly at the end",
};

const TROUBLES: Readonly<Record<Trouble, string>> = {
  blocked: "We can't hear you yet. Your browser is blocking the microphone. Click the icon next to the web address, choose Allow, then try again.",
  missing: "We can't find a microphone. Connect one, then try again.",
  taken: "Another app is using your microphone. Close it, then try again.",
  unable: "This browser can't record here. Open this page in Safari, Chrome or Firefox, or use a recording from another app.",
  unreadable: "We can't open this recording. Try again, or use a WAV, MP3 or M4A file.",
  large: "This file is too large. Use a recording of less than 90 seconds.",
};

const WRONG_CLIP: Readonly<Record<"short" | "quiet", string>> = {
  short: "That was too short. Read all of the text out loud. It takes about 40 seconds.",
  quiet: "We could hardly hear you. Come closer to the microphone and read it again.",
};

type Making = { readonly replaces: AccountVoice | null } | null;

function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, "0")}`;
}

function VoiceRow({ voice, onAgain }: { readonly voice: AccountVoice; readonly onAgain: () => void }) {
  const work = useWork();
  const [said, setSaid] = useState("");
  const [newName, setNewName] = useState<string | null>(null);

  const listen = () => {
    const sound = soundOf(voice.voiceId);
    void playSound(
      voice.voiceId,
      sound.then((told) => (told.ok ? told.gives.address : null)),
    );
    work.attempt(async () => {
      const told = await sound;
      setSaid(told.ok ? told.gives.said : "");
      return told.ok ? "" : told.message;
    });
  };

  const rename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = (newName ?? "").trim();
    if (name === "") return;
    work.attempt(async () => {
      const problem = await renameVoice(voice.voiceId, name);
      if (problem === "") setNewName(null);
      return problem;
    });
  };

  return (
    <li aria-label={voice.name} className="flex flex-col gap-3 rounded-lg border border-border bg-background p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-semibold break-words text-foreground">{voice.name}</span>
          <span className="text-xs text-muted-foreground">{voice.line}</span>
        </div>
        {voice.isChosen ? (
          <span className="shrink-0 rounded-sm border border-border bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground">Speaks in your calls</span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PlayButton what={voice.voiceId} size="sm" play="Listen" onPress={listen} />
        {voice.isChosen ? null : (
          <Button
            size="sm"
            variant="primary"
            loading={work.busy}
            data-story='spec/core/home.md, "Story: Pick who speaks for me and see what I have left"'
            data-quint="whoSpeaks"
            onClick={() => work.attempt(() => chooseVoice(voice.voiceId))}
          >
            Use this voice
          </Button>
        )}
        {voice.kind === "own" ? (
          <>
            <Button size="sm" variant="outline" onClick={() => setNewName(newName === null ? voice.name : null)}>
              Rename
            </Button>
            <Button size="sm" variant="outline" onClick={onAgain}>
              Record again
            </Button>
            <span data-story='spec/cloud/voices.md, "Story: Speak with my own copied voice"' data-quint="removeVoice" className="flex">
              <AskTwice
                action="Delete"
                question={`Delete ${voice.name}? You can't use it any more, and we can't bring it back.`}
                yes="Yes, delete it"
                busy={work.busy}
                onYes={() => work.attempt(() => deleteVoice(voice.voiceId))}
              />
            </span>
          </>
        ) : null}
      </div>

      {newName === null ? null : (
        <form onSubmit={rename} className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={`New name for ${voice.name}`}
            value={newName}
            maxLength={CLOUD_LIMITS.voiceNameLetters}
            autoComplete="off"
            onChange={(event) => setNewName(event.target.value)}
            className="max-w-xs text-xs"
          />
          <Button type="submit" size="sm" disabled={newName.trim() === ""} loading={work.busy}>
            Save name
          </Button>
        </form>
      )}

      {said === "" ? null : (
        <p role="status" className="text-xs text-muted-foreground">
          It says: “{said}”
        </p>
      )}
      {work.problem === "" ? null : <Alert variant="destructive">{work.problem}</Alert>}
    </li>
  );
}

function RecordStep({ given }: { readonly given: ReadingText }) {
  const now = useStore(recording);
  const start = () => {
    stopSound();
    void startRecording(given.sentenceId);
  };

  return (
    <>
      <p className="text-sm text-muted-foreground">
        In a quiet spot, read only this text, from the first word, like you normally talk. The first {String(CLOUD_LIMITS.voiceClipUsedSeconds)} seconds make
        your voice.
      </p>
      <section aria-label="Read this out loud" className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4 text-lg leading-relaxed">
        <p className="font-medium">{given.words}</p>
        {given.page.split("\n\n").map((part) => (
          <p key={part}>{part}</p>
        ))}
      </section>

      {now.at === "recording" ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3 text-sm">
            <p role="status" className="font-medium">
              {now.seconds >= CLOUD_LIMITS.voiceClipUsedSeconds ? "That is enough. You can stop now." : HINTS[now.hint]}
            </p>
            <span aria-label="Recorded so far">{clock(now.seconds)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={stopRecording}>
              Stop
            </Button>
            <Button variant="ghost" onClick={forgetRecording}>
              Start over
            </Button>
          </div>
        </div>
      ) : now.at === "asking" ? (
        <p role="status" className="text-sm">
          Your browser asks for your microphone now. Choose Allow.
        </p>
      ) : now.at === "reading" ? (
        <p role="status" className="text-sm">
          One moment…
        </p>
      ) : (
        <>
          {now.at === "trouble" ? <Alert variant="destructive">{TROUBLES[now.trouble]}</Alert> : null}
          <div>
            <Button variant="primary" onClick={start}>
              {now.at === "trouble" ? "Try again" : "Start recording"}
            </Button>
          </div>
          <details>
            <summary className={cn("inline-flex min-h-9 cursor-pointer items-center rounded-md text-sm font-medium text-info", focusRing)}>
              I want to record with another app
            </summary>
            <div className="flex flex-col gap-2 pt-2 text-sm">
              <Label htmlFor="bluebox-own-voice-file">Read the same text out loud, from the first word, and choose the recording here.</Label>
              <Input
                id="bluebox-own-voice-file"
                type="file"
                accept="audio/*"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file !== undefined) readFile(file, given.sentenceId);
                }}
                className="cursor-pointer text-xs"
              />
            </div>
          </details>
        </>
      )}
    </>
  );
}

function CheckStep({
  clip,
  replaces,
  firstName,
  onDone,
}: {
  readonly clip: Ready;
  readonly replaces: AccountVoice | null;
  readonly firstName: string;
  readonly onDone: (made: AccountVoice) => void;
}) {
  const work = useWork();
  const [name, setName] = useState(firstName);

  const readAgain = (otherWords: boolean) => {
    forgetRecording();
    if (otherWords) readingText.reload();
  };

  const make = () =>
    work.attempt(async () => {
      stopSound();
      const told = await makeVoice({ file: clip.file, sentenceId: clip.sentenceId, name: name.trim(), replaces: replaces?.voiceId ?? null });
      if (!told.ok) return told.message;
      forgetRecording();
      onDone(told.gives);
      return "";
    });

  if (clip.wrong !== null) {
    return (
      <>
        <Alert variant="destructive">{WRONG_CLIP[clip.wrong]}</Alert>
        <div>
          <Button variant="primary" onClick={() => readAgain(false)}>
            Record again
          </Button>
        </div>
      </>
    );
  }
  if (work.busy) {
    return (
      <p role="status" className="rounded-lg border border-border bg-background p-4 text-sm">
        Making your voice… Bluebox asks you in its own window on this Mac now. Say yes there. Then it can take a minute, so keep this page open.
      </p>
    );
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">Listen to your recording once. The better it is, the better your voice gets.</p>
      {clip.cut ? <Alert variant="info">Your recording was long, so we took the first {String(CLOUD_LIMITS.voiceClipMostSeconds)} seconds.</Alert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <PlayButton what="recording" size="sm" play={`Play my recording (${clock(clip.seconds)})`} onPress={() => void playSound("recording", clip.address)} />
        <Button size="sm" variant="outline" onClick={() => readAgain(false)}>
          Record again
        </Button>
        <Button size="sm" variant="ghost" onClick={() => readAgain(true)}>
          Give me other words
        </Button>
      </div>
      <div className="flex max-w-xs flex-col gap-1">
        <Label htmlFor="bluebox-own-voice-name" className="text-xs text-muted-foreground">
          Name of this voice
        </Label>
        <Input
          id="bluebox-own-voice-name"
          value={name}
          maxLength={CLOUD_LIMITS.voiceNameLetters}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
          className="text-xs"
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Only copy your own voice. When you press the button, Bluebox asks you in its own window on this Mac. Say yes only if you are 18 or older and it is your
        own voice. The copy is made by the Bluebox service and kept until you delete it.
      </p>
      {work.problem === "" ? null : <Alert variant="destructive">{work.problem}</Alert>}
      <div>
        <Button
          variant="primary"
          disabled={name.trim() === ""}
          data-story='spec/cloud/voices.md, "Story: Speak with my own copied voice"'
          data-quint="mayMakeVoice"
          onClick={make}
        >
          Make my voice
        </Button>
      </div>
      {replaces === null ? null : <p className="text-sm text-muted-foreground">The new voice takes the place of {replaces.name}, as soon as it is made.</p>}
    </>
  );
}

function MakeVoice({
  view,
  replaces,
  onDone,
  onBack,
}: {
  readonly view: AccountVoices;
  readonly replaces: AccountVoice | null;
  readonly onDone: (made: AccountVoice) => void;
  readonly onBack: () => void;
}) {
  const now = useStore(recording);
  const given = useResource(readingText);
  const firstName = replaces?.name ?? (view.ownUsed === 0 ? "My voice" : `My voice ${String(view.ownUsed + 1)}`);

  return (
    <Card data-story='spec/cloud/voices.md, "Story: Speak with my own copied voice"' className="gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>{now.at === "ready" ? "Does this sound like you?" : "Read this out loud"}</CardTitle>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            forgetRecording();
            onBack();
          }}
        >
          Back to my voices
        </Button>
      </div>
      {now.at === "ready" ? (
        <CheckStep key={now.clip.address} clip={now.clip} replaces={replaces} firstName={firstName} onDone={onDone} />
      ) : given === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          Getting your text ready…
        </p>
      ) : given.ok ? (
        <RecordStep given={given.gives} />
      ) : (
        <>
          <Alert variant="destructive">{given.message}</Alert>
          <div>
            <Button size="sm" variant="outline" onClick={readingText.reload}>
              Try again
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

function YourVoices() {
  const theirs = useResource(accountVoices);
  const [making, setMaking] = useState<Making>(null);
  const [news, setNews] = useState("");

  if (theirs === null) {
    return (
      <Card className="gap-4 p-5">
        <CardTitle>Your voices</CardTitle>
        <p role="status" className="text-sm text-muted-foreground">
          Getting your voices…
        </p>
      </Card>
    );
  }
  if (!theirs.ok) {
    return (
      <Card className="gap-4 p-5">
        <CardTitle>Your voices</CardTitle>
        <Alert variant="destructive">{theirs.message}</Alert>
        <div>
          <Button size="sm" variant="outline" onClick={accountVoices.reload}>
            Try again
          </Button>
        </div>
      </Card>
    );
  }
  const view = theirs.gives;
  if (making !== null) {
    return (
      <MakeVoice
        view={view}
        replaces={view.voices.find(({ voiceId }) => voiceId === making.replaces?.voiceId) ?? null}
        onBack={() => setMaking(null)}
        onDone={(made) => {
          setMaking(null);
          setNews(`${made.name} is ready, and it speaks in your calls from now on.`);
        }}
      />
    );
  }
  const begin = (replaces: AccountVoice | null) => {
    setNews("");
    setMaking({ replaces });
  };
  return (
    <Card data-story='spec/core/home.md, "Story: Pick who speaks for me and see what I have left"' className="gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Your voices</CardTitle>
        <span className="text-xs text-muted-foreground">
          {String(view.ownUsed)} of {String(view.ownAllowed)} own voices
        </span>
      </div>
      <p className="text-sm text-muted-foreground">One voice speaks in your calls. Pick a ready one, or make a copy of your own voice by reading a few lines out loud.</p>
      {news === "" ? null : <Alert variant="ok">{news}</Alert>}
      {view.voices.length === 0 ? (
        <p className="text-sm">The ready voices are away for a moment. A copy of your own voice works, too.</p>
      ) : (
        <ul aria-label="Your voices" className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {view.voices.map((voice) => (
            <VoiceRow key={voice.voiceId} voice={voice} onAgain={() => begin(voice)} />
          ))}
        </ul>
      )}
      {view.whyNoOwn === null ? (
        <div>
          <Button variant="outline" onClick={() => begin(null)}>
            {view.ownUsed === 0 ? "Make a copy of my voice" : "Add another voice"}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{view.whyNoOwn}</p>
      )}
    </Card>
  );
}

function ServiceRows({ engines }: { readonly engines: ConsoleSnapshot["metadata"]["engines"] }) {
  return engines.length === 0 ? null : (
    <ul aria-label="Bluebox service" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {engines.map((engine) => (
        <li key={engine.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
          <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", engine.ready ? "bg-ok" : "bg-muted-foreground")} />
          <span className="font-medium text-foreground">{engine.role === "tts" ? "Voice" : "Listening"}</span>
          <span className="truncate text-muted-foreground">{engine.detail}</span>
        </li>
      ))}
    </ul>
  );
}

export function VoicePanel({
  snapshot,
  audition,
  actions,
}: {
  readonly snapshot: ConsoleSnapshot;
  readonly audition: VoiceAuditionState;
  readonly actions: ConsoleActions;
}) {
  const isLocal = runsLocalEngines(snapshot);
  return (
    <div className="flex flex-col gap-4">
      {isLocal ? null : <ServiceRows engines={snapshot.metadata.engines} />}
      <YourVoices />
      <details
        data-story='spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"'
        data-quint="engineSource"
        className="rounded-lg border border-border bg-card px-4 py-1 text-sm"
      >
        <summary className={cn("flex min-h-9 cursor-pointer items-center rounded-md text-muted-foreground", focusRing)}>
          Use a voice on this computer instead
        </summary>
        <div className="flex flex-col gap-4 pt-2 pb-3">
          {isLocal ? (
            <>
              <p>
                Bluebox runs with the engines on this computer right now, because it was started with <code className="font-mono text-xs">--local</code>. Calls
                speak with one of the voices below, and a copy made here stays on this computer. Start Bluebox without{" "}
                <code className="font-mono text-xs">--local</code> to go back to your voices above.
              </p>
              <VoiceLabPanel snapshot={snapshot} audition={audition} actions={actions} />
            </>
          ) : (
            <>
              <p>
                Bluebox can also speak, listen and think with engines on this computer. They are a separate download of about 4 GB, and they are not part of a
                normal install. To use them, stop Bluebox and start it like this. It counts for that run only.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <pre role="region" aria-label="Start Bluebox with the engines on this computer" tabIndex={0} className="overflow-x-auto rounded-md border border-border bg-muted p-3 font-mono text-xs">
                  <code>{LOCAL_LINE}</code>
                </pre>
                <CopyButton text={LOCAL_LINE} ariaLabel="Copy the command" variant="subtle" />
              </div>
            </>
          )}
        </div>
      </details>
    </div>
  );
}
