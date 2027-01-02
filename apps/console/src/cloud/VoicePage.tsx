// spec/console/index.md, "Story: Make my own voice in the browser"; spec/cloud/voices.md, "Story: Speak with my own copied voice"
import { CLOUD_LIMITS, VOICE_PREVIEW, type OfferView, type VoiceView, type VoicesView } from "@bluebox/core";
import { Alert, Checkbox, Input, Spinner, cn, focusRing } from "@repo/ui";
import { useId, useState, type ReactNode } from "react";
import { maySendRecording, nextStep } from "../../gen/console.ts";
import { Panel } from "../components/shared.tsx";
import { takesNewPeople } from "../place.ts";
import { createResource, useResource } from "../resource.ts";
import { copyVoice, previewVoice, showVoices, voices } from "../voice/calls.ts";
import { heard, noteHeard } from "../voice/heard.ts";
import { forgetRecording, readFile, recording, startRecording, stopRecording, type Hint, type Ready, type Trouble } from "../voice/recorder.ts";
import { playSound, stopSound } from "../voice/speaker.ts";
import { useStore } from "../voice/store.ts";
import { callCloud, type Refusal, type Reply } from "./client.ts";
import { AskTwice, HostedOnly, Lead, LinkButton, Loaded, NewTabLink, Page, PressButton, Problem, StepTitle, showFromTheTop } from "./parts.tsx";
import { PatientWords, PlayButton } from "./PlayButton.tsx";
import { SignInForm } from "./SignInForm.tsx";
import { account, showAccount, useWork } from "./state.ts";
import { dayWords } from "./words.ts";

const TRIED_KEPT_DAYS = 7;
const MISSES_UNTIL_ANOTHER_WAY = 2;
const SENTENCE_FRESH_MS = (CLOUD_LIMITS.voiceSentenceSeconds - 240) * 1000;
const USED_SECONDS = CLOUD_LIMITS.voiceClipUsedSeconds;

const HINTS: Readonly<Record<Hint, string>> = {
  waking: "One moment. Your microphone is starting.",
  start: "We are listening. Start reading.",
  good: "Sounds good",
  louder: "A little louder, please",
  noisy: "It's noisy here. Try a quieter spot.",
  ending: "Nearly at the end",
};

const BLOCKED = "We can't hear you yet. Your browser is blocking the microphone.";
const HEARD_ENOUGH = "You heard this as often as we can play it in one day. Listen again tomorrow.";

const TROUBLES: Readonly<Record<Trouble, string>> = {
  blocked: `${BLOCKED} Click the icon next to the web address, choose Allow, then try again.`,
  missing: "We can't find a microphone. Connect one, or open this page on your phone, then try again.",
  taken: "Another app is using your microphone. Close it, then try again.",
  unable: "This browser can't record here. Open this page in Safari, Chrome or Firefox, or use a recording from another app.",
  unreadable: "We can't open this recording. Try again, or use a WAV, MP3 or M4A file.",
  large: "This file is too large. Use a recording of less than 90 seconds.",
};

const WRONG_CLIP: Readonly<Record<"short" | "long" | "quiet", string>> = {
  short: "That was too short. Read all of the text out loud. It takes about 40 seconds.",
  long: `That was too long. Keep it under ${String(CLOUD_LIMITS.voiceClipMostSeconds)} seconds.`,
  quiet: "We could hardly hear you. Come closer to the microphone and read it again.",
};

interface Sentence {
  readonly sentenceId: string;
  readonly sentence: string;
  readonly page: readonly string[];
  readonly askedAt: number;
}

const newSentence = createResource<Reply<Sentence> | null>(null, async (signal) => {
  if (recording.get().at === "ready") return null;
  const reply = await callCloud("POST /api/cloud/voices/sentence", { signal });
  if (!reply.ok && reply.refusal.error === "SIGN_IN") account.set({ ok: false, refusal: reply.refusal });
  return reply.ok ? { ok: true, gives: { ...reply.gives, askedAt: Date.now() } } : reply;
});

function readAgain(oldSentence: boolean): void {
  forgetRecording();
  if (oldSentence || newSentence.get() === null) newSentence.reload();
}

function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, "0")}`;
}

function Step({ number, children }: { readonly number: number; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="font-medium text-info">Step {number} of 3</p>
      {children}
    </div>
  );
}

function onAPhone(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}

function TroubleWords({ trouble }: { readonly trouble: Trouble }) {
  if (!onAPhone() || (trouble !== "blocked" && trouble !== "missing")) return <Problem message={TROUBLES[trouble]} />;
  if (trouble === "missing") return <Problem message="We can't find a microphone. Close other apps that use it, take off your headset, then try again." />;
  return (
    <Alert ref={showFromTheTop} variant="destructive" className="flex scroll-my-20 flex-col gap-2">
      <p>{BLOCKED}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        <li>iPhone: Tap the button next to the web address, then Website Settings, then Microphone, and choose Allow.</li>
        <li>Android: Tap the icon next to the web address, then Permissions, then Microphone, and choose Allow.</li>
      </ul>
      <p>Did you open this page inside another app? Open it in Safari or Chrome instead.</p>
    </Alert>
  );
}

function OtherRecording({ sentenceId }: { readonly sentenceId: string }) {
  const id = useId();
  return (
    <details className="rounded-lg">
      <summary className={cn("scroll-mb-52 inline-flex min-h-11 cursor-pointer items-center rounded-md font-medium text-info", focusRing)}>
        I want to record with another app
      </summary>
      <div className="flex flex-col gap-2 pt-2">
        <label htmlFor={id}>Read the same text out loud, from the first word, and choose the recording here.</label>
        <Input
          id={id}
          type="file"
          accept="audio/*"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file !== undefined) readFile(file, sentenceId);
          }}
          className="scroll-mb-52 cursor-pointer"
        />
      </div>
    </details>
  );
}

function RecordStep({ given, renewed, onTooOld }: { readonly given: Sentence; readonly renewed: boolean; readonly onTooOld: () => void }) {
  const now = useStore(recording);
  const start = () => {
    if (Date.now() - given.askedAt > SENTENCE_FRESH_MS) {
      onTooOld();
      return;
    }
    stopSound();
    void startRecording(given.sentenceId);
  };
  const on = now.at === "recording";
  return (
    <>
      <Step number={2}>
        <StepTitle>Read this out loud</StepTitle>
        <Lead>In a quiet spot, read only this text, from the first word, like you normally talk. The first {String(USED_SECONDS)} seconds make your voice.</Lead>
      </Step>
      {renewed ? <Alert variant="info">You waited a while, so the first sentence is a new one. Press the button again.</Alert> : null}
      <Panel ariaLabel="Read this out loud" onShown={on ? showFromTheTop : undefined} className="text-xl leading-relaxed sm:text-2xl sm:leading-relaxed">
        <p className="font-medium">{given.sentence}</p>
        {given.page.map((part) => (
          <p key={part}>{part}</p>
        ))}
      </Panel>
      <div className={cn("bottom-3 z-10 flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-lg sm:p-5", now.at === "trouble" ? "" : "sticky")}>
        {on ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <p role="status" className="font-medium">
                {now.seconds >= USED_SECONDS ? "That is enough. You can stop now." : HINTS[now.hint]}
              </p>
              <span aria-label="Recorded so far">{clock(now.seconds)}</span>
            </div>
            <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
              <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${String(Math.round(now.level * 100))}%` }} />
            </div>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <PressButton strong size="lg" onPress={stopRecording}>
                Stop
              </PressButton>
              <PressButton quiet onPress={forgetRecording}>
                Start over
              </PressButton>
            </div>
          </>
        ) : now.at === "asking" ? (
          <p role="status">Your browser asks for your microphone now. Choose Allow.</p>
        ) : now.at === "reading" ? (
          <p role="status" className="flex items-center gap-3">
            <Spinner size="sm" aria-hidden /> One moment…
          </p>
        ) : (
          <>
            {now.at === "trouble" ? <TroubleWords trouble={now.trouble} /> : null}
            <PressButton strong size="lg" onPress={start}>
              {now.at === "trouble" ? "Try again" : "Start recording"}
            </PressButton>
            {now.at === "trouble" ? null : (
              <p className="text-center text-muted-foreground">Your browser asks for your microphone first. Choose Allow.</p>
            )}
          </>
        )}
      </div>
      {on || now.at === "asking" || now.at === "reading" ? null : <OtherRecording sentenceId={given.sentenceId} />}
    </>
  );
}

function CheckStep({
  clip,
  view,
  replaces,
  name,
  misses,
  onMissed,
  onName,
  onDone,
}: {
  readonly clip: Ready;
  readonly view: VoicesView;
  readonly replaces: VoiceView | null;
  readonly name: string;
  readonly misses: number;
  readonly onMissed: () => void;
  readonly onName: (name: string) => void;
  readonly onDone: () => void;
}) {
  const agreeId = useId();
  const nameId = useId();
  const [listened, setListened] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const work = useWork();
  const mayAsk = maySendRecording(listened, agreed, work.busy) && name.trim() !== "";

  const make = () =>
    work.attempt(async () => {
      setRefused(null);
      stopSound();
      const reply = await copyVoice({ file: clip.file, sentenceId: clip.sentenceId, name: name.trim(), replaces: replaces?.id ?? null });
      if (reply.ok) {
        showVoices(reply.gives);
        forgetRecording();
        onDone();
        return "";
      }
      if (reply.refusal.error === "SIGN_IN") {
        account.set({ ok: false, refusal: reply.refusal });
        return "";
      }
      setRefused(reply.refusal);
      if (reply.refusal.error === "VOICE_CHECK") onMissed();
      return reply.refusal.error === "VOICE_CHECK" && reply.refusal.why !== undefined ? WRONG_CLIP[reply.refusal.why] : reply.refusal.message;
    });

  if (clip.wrong !== null) {
    return (
      <Step number={2}>
        <StepTitle>Let&apos;s try that again</StepTitle>
        <Problem message={WRONG_CLIP[clip.wrong]} />
        <div className="flex flex-wrap gap-3">
          <PressButton strong size="lg" onPress={() => readAgain(false)}>
            Record again
          </PressButton>
        </div>
      </Step>
    );
  }
  if (work.busy) {
    return (
      <Step number={2}>
        <StepTitle>Making your voice…</StepTitle>
        <Panel ariaLabel="Making your voice" className="flex-row items-center text-lg">
          <Spinner size="lg" aria-hidden className="shrink-0 text-info" />
          <PatientWords first="This can take a minute. Keep this page open." later="Still working on it. You don't need to do anything. Keep this page open." />
        </Panel>
      </Step>
    );
  }
  const mustReadAgain = refused?.error === "VOICE_CHECK" || refused?.error === "NOT_FOUND";
  return (
    <>
      <Step number={2}>
        <StepTitle>{work.problem === "" ? "Does this sound like you?" : "That did not work"}</StepTitle>
        {work.problem === "" ? <Lead>Listen to your recording once. The better it is, the better your voice gets.</Lead> : <Problem message={work.problem} />}
        {refused?.error === "VOICE_CHECK" && misses >= MISSES_UNTIL_ANOTHER_WAY && view.ready.length > 0 ? (
          <p>
            This is not your fault: some voices and accents are hard for this step. A <a href="/dashboard">ready voice</a> can speak for you, too.
          </p>
        ) : null}
      </Step>
      <Panel ariaLabel="Your recording">
        {clip.cut ? <Alert variant="info">Your recording was long, so we took the first {String(CLOUD_LIMITS.voiceClipMostSeconds)} seconds.</Alert> : null}
        <div className="flex flex-wrap items-center gap-3">
          <PlayButton
            what="recording"
            play={`Play my recording (${clock(clip.seconds)})`}
            strong={!listened}
            onPress={() => void playSound("recording", clip.address).then((played) => setListened((before) => before || played))}
          />
          {mustReadAgain ? null : <PressButton onPress={() => readAgain(false)}>Record again</PressButton>}
        </div>
        {view.voices.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={nameId} className="font-medium">
              Name of this voice
            </label>
            <Input id={nameId} value={name} maxLength={CLOUD_LIMITS.voiceNameLetters} autoComplete="off" onChange={(event) => onName(event.target.value)} />
          </div>
        ) : null}
        <div className="flex items-start gap-3 border-t border-border pt-4">
          <Checkbox id={agreeId} checked={agreed} onCheckedChange={(checked) => setAgreed(checked === true)} className="mt-0.5" />
          <label htmlFor={agreeId} className="cursor-pointer">
            This is my own voice, I am 18 or older, and I agree that Bluebox makes a copy of it for me to use.
          </label>
        </div>
        <p className="text-muted-foreground">
          Only copy your own voice. Copying someone else&apos;s voice is not allowed. The voice company Cartesia makes the copy from your recording. It is
          kept until you delete it, or for {String(TRIED_KEPT_DAYS)} days without a plan. <NewTabLink href="/privacy">What we keep about you</NewTabLink>
        </p>
        {mustReadAgain ? (
          <div className="flex flex-wrap gap-3">
            <PressButton strong size="lg" onPress={() => readAgain(refused.error === "NOT_FOUND")}>
              Record again
            </PressButton>
            {refused.error === "VOICE_CHECK" ? (
              <PressButton size="lg" onPress={() => readAgain(true)}>
                Give me other words
              </PressButton>
            ) : null}
          </div>
        ) : (
          <>
            <div data-story='spec/console/index.md, "Story: Make my own voice in the browser"' className="flex flex-col">
              <PressButton strong={listened} size="lg" off={!mayAsk} onPress={make}>
                Make my voice
              </PressButton>
            </div>
            {mayAsk ? null : (
              <p className="text-center text-muted-foreground">
                {!listened ? "First play your recording." : !agreed ? "Then tick the box above." : "Give this voice a name."}
              </p>
            )}
            {replaces === null ? null : <p className="text-center text-muted-foreground">The new voice takes the place of {replaces.name}, as soon as it is made.</p>}
          </>
        )}
      </Panel>
    </>
  );
}

function MakeVoice({
  view,
  replaces,
  name = replaces?.name ?? (view.voices.length === 0 ? "My voice" : `My voice ${String(view.voices.length + 1)}`),
  onName,
  onDone,
  onBack,
}: {
  readonly view: VoicesView;
  readonly replaces: VoiceView | null;
  readonly name?: string | undefined;
  readonly onName: (name: string) => void;
  readonly onDone: () => void;
  readonly onBack: (() => void) | null;
}) {
  const now = useStore(recording);
  const given = useResource(newSentence);
  const [renewed, setRenewed] = useState(false);
  const [misses, setMisses] = useState(0);
  const back =
    onBack === null ? null : (
      <div>
        <PressButton
          quiet
          size="sm"
          onPress={() => {
            forgetRecording();
            onBack();
          }}
        >
          Back to my voice
        </PressButton>
      </div>
    );
  if (now.at === "ready") {
    return (
      <>
        <CheckStep key={now.clip.address} clip={now.clip} view={view} replaces={replaces} name={name} misses={misses} onMissed={() => setMisses((before) => before + 1)} onName={onName} onDone={onDone} />
        {back}
      </>
    );
  }
  if (given === null) return <Panel><p role="status">Getting your text ready…</p></Panel>;
  if (!given.ok) {
    return (
      <Panel>
        <StepTitle>We can&apos;t make a voice right now</StepTitle>
        <Problem message={given.refusal.message} />
        <div>
          <PressButton onPress={newSentence.reload}>Try again</PressButton>
        </div>
        {back}
      </Panel>
    );
  }
  return (
    <>
      <RecordStep
        given={given.gives}
        renewed={renewed}
        onTooOld={() => {
          setRenewed(true);
          newSentence.reload();
        }}
      />
      {back}
    </>
  );
}

const previews = new Map<string, string>();

async function getPreview(voiceId: string): Promise<Reply<string>> {
  const reply = await previewVoice(voiceId);
  if (!reply.ok) return reply;
  const address = URL.createObjectURL(reply.gives);
  previews.set(voiceId, address);
  return { ok: true, gives: address };
}

function useHear(voice: VoiceView): { readonly hear: () => void; readonly heardEnough: boolean; readonly problem: string } {
  const work = useWork();
  const [heardEnough, setHeardEnough] = useState(false);
  return {
    heardEnough,
    problem: work.problem,
    hear: () => {
      const sound = previews.get(voice.id) ?? getPreview(voice.id);
      const played = playSound(voice.id, typeof sound === "string" ? sound : sound.then((reply) => (reply.ok ? reply.gives : null)));
      work.attempt(async () => {
        const reply = typeof sound === "string" ? null : await sound;
        if (reply?.ok === false) {
          const { refusal } = reply;
          if (refusal.error === "SIGN_IN") account.set({ ok: false, refusal });
          setHeardEnough(refusal.error === "TOO_OFTEN");
          return refusal.error === "TOO_OFTEN" ? HEARD_ENOUGH : refusal.message;
        }
        if (await played) noteHeard(voice.id);
        return "";
      });
    },
  };
}

function HearStep({ voice, onAgain }: { readonly voice: VoiceView; readonly onAgain: () => void }) {
  const { hear, heardEnough, problem } = useHear(voice);
  const heardIt = useStore(heard).includes(voice.id);
  const step = nextStep(true, true, false, heardIt || heardEnough);
  return (
    <>
      <Step number={3}>
        <StepTitle>Here you are.</StepTitle>
        <Lead>You never said this out loud. Press the button and listen.</Lead>
      </Step>
      <Panel ariaLabel="Hear yourself">
        <blockquote className="text-xl leading-relaxed font-medium sm:text-2xl sm:leading-relaxed">“{VOICE_PREVIEW}”</blockquote>
        <PlayButton what={voice.id} play={heardIt ? "Hear it again" : "Hear yourself"} strong={step === "HearStep"} size="lg" onPress={hear} />
        <Problem message={problem} />
        {step === "PayStep" ? (
          <LinkButton href="/plans" strong size="lg">
            {heardIt ? "Sounds like me. Go on" : "See the plans"}
          </LinkButton>
        ) : null}
        <PressButton quiet onPress={onAgain}>
          Not quite, record again
        </PressButton>
      </Panel>
    </>
  );
}

function DeleteVoice({ voice, action }: { readonly voice: VoiceView; readonly action: string }) {
  const work = useWork();
  return (
    <>
      <div className="flex">
        <AskTwice
          action={action}
          question={`${action === "Delete" ? `Delete ${voice.name}` : action}? You can't use it any more, and we can't bring it back.`}
          yes="Yes, delete it"
          busy={work.busy}
          onYes={() => work.run("DELETE /api/cloud/voices/:id", { params: { id: voice.id } }, showVoices)}
        />
      </div>
      <Problem message={work.problem} />
    </>
  );
}

function VoiceRow({ voice, onAgain }: { readonly voice: VoiceView; readonly onAgain: () => void }) {
  const { hear, problem } = useHear(voice);
  return (
    <li className="flex flex-col gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <div>
        <h2 className="text-xl font-semibold break-words">{voice.name}</h2>
        <p className="text-muted-foreground">Made on {dayWords(voice.createdAt)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <PlayButton what={voice.id} play="Listen" onPress={hear} />
        <PressButton onPress={onAgain}>Record again</PressButton>
        <DeleteVoice voice={voice} action="Delete" />
      </div>
      <Problem message={problem} />
    </li>
  );
}

function YourVoices({ view, onAgain, onMore }: { readonly view: VoicesView; readonly onAgain: (voice: VoiceView) => void; readonly onMore: () => void }) {
  return (
    <Panel ariaLabel="Your voices">
      <ul className="flex flex-col gap-5">
        {view.voices.map((voice) => (
          <VoiceRow key={voice.id} voice={voice} onAgain={() => onAgain(voice)} />
        ))}
      </ul>
      {view.mayAdd ? (
        <div className="border-t border-border pt-5">
          <PressButton onPress={onMore}>Add another voice</PressButton>
        </div>
      ) : null}
    </Panel>
  );
}

type Making = { readonly replaces: VoiceView | null; readonly name?: string } | null;

function TypeInstead() {
  return (
    <p className="text-muted-foreground">
      A ready voice can speak, too. <a href="/create">Type words and hear them</a>
    </p>
  );
}

function WithVoices({ view, making, setMaking }: { readonly view: VoicesView; readonly making: Making; readonly setMaking: (next: Making) => void }) {
  const waiting = useStore(recording).at === "ready";
  const [newest] = view.voices;
  if (newest === undefined || making !== null || waiting) {
    const chosen = view.voices.find(({ id }) => id === making?.replaces?.id);
    return (
      <>
        <MakeVoice
          view={view}
          replaces={chosen ?? (view.mayAdd ? null : (newest ?? null))}
          name={making?.name}
          onName={(name) => setMaking({ replaces: making?.replaces ?? null, name })}
          onDone={() => setMaking(null)}
          onBack={newest === undefined ? null : () => setMaking(null)}
        />
        {view.ready.length > 0 ? <TypeInstead /> : null}
      </>
    );
  }
  if (nextStep(true, true, view.maySpeak, false) === "TypeStep") {
    return (
      <>
        <StepTitle>{view.voices.length === 1 ? "Your voice" : "Your voices"}</StepTitle>
        <Lead>Only you can use {view.voices.length === 1 ? "it" : "them"}.</Lead>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/dashboard" strong size="lg">
            Call with my voice
          </LinkButton>
          <LinkButton href="/create" size="lg">
            Type something
          </LinkButton>
        </div>
        <YourVoices view={view} onAgain={(voice) => setMaking({ replaces: voice })} onMore={() => setMaking({ replaces: null })} />
      </>
    );
  }
  const others = view.voices.filter(({ id }) => id !== newest.id);
  return (
    <>
      <HearStep key={newest.id} voice={newest} onAgain={() => setMaking({ replaces: newest })} />
      <DeleteVoice voice={newest} action={others.length === 0 ? "Delete my voice" : `Delete ${newest.name}`} />
      {others.length === 0 ? null : (
        <YourVoices view={{ ...view, voices: others }} onAgain={(voice) => setMaking({ replaces: voice })} onMore={() => setMaking({ replaces: null })} />
      )}
    </>
  );
}

function Steps({ offer }: { readonly offer: OfferView }) {
  const person = useResource(account);
  const now = useStore(recording);
  const [making, setMaking] = useState<Making>(null);
  if (person !== null && !person.ok && person.refusal.error === "SIGN_IN") {
    const waiting = now.at === "ready";
    return (
      <>
        {waiting || takesNewPeople({ offer }) ? (
          <Step number={1}>
            <StepTitle>{waiting ? "Sign in again" : "Where should we save your voice?"}</StepTitle>
            <Lead>
              {waiting
                ? "Your recording is still here. You don't need to read it again."
                : "Your voice belongs to you alone, so it needs an account. Then you read a few lines and hear yourself. That part is free."}
            </Lead>
          </Step>
        ) : (
          <>
            <StepTitle>We are not open for new people right now</StepTitle>
            <Lead>Do you have an account already? Then sign in here.</Lead>
          </>
        )}
        <Panel ariaLabel="Sign in">
          <SignInForm
            offer={offer}
            onIn={(gives) => {
              showAccount(gives);
              return "";
            }}
          />
        </Panel>
      </>
    );
  }
  return (
    <Loaded from={account} next="/voice">
      {() => (
        <Loaded from={voices} next="/voice">
          {(view) => <WithVoices view={view} making={making} setMaking={setMaking} />}
        </Loaded>
      )}
    </Loaded>
  );
}

export default function VoicePage() {
  return (
    <Page at="/voice">
      <section aria-label="Make my voice" data-story='spec/console/index.md, "Story: Make my own voice in the browser"' className="flex flex-col gap-6">
        <HostedOnly>{(offer) => <Steps offer={offer} />}</HostedOnly>
      </section>
    </Page>
  );
}

