// spec/console/index.md, "Story: Type words and hear them in my voice"
import { Plans, type OfferView, type VoicesView, type WalletView } from "@bluebox/core";
import { Button, Textarea, cn, focusRing } from "@repo/ui";
import { useId, useState } from "react";
import { firstVoice, maySendText, mostLetters } from "../../gen/console.ts";
import { Panel } from "../components/shared.tsx";
import { keepHere, keptHere } from "../keep.ts";
import { askToSpeak, readSound, voices } from "../voice/calls.ts";
import { askBeforeLeaving } from "../voice/leaving.ts";
import { wavFile } from "../voice/sound.ts";
import { playLive, playSound, speaker, stopSound } from "../voice/speaker.ts";
import { createStore, useStore } from "../voice/store.ts";
import { callCloud } from "./client.ts";
import { lookUpCost } from "./cost.ts";
import { Lead, LinkButton, Loaded, NewTabLink, Page, PressButton, Problem, SignedIn, StepTitle } from "./parts.tsx";
import { account, showWallet, useWork, wallet } from "./state.ts";
import { PatientWords, PlayButton } from "./PlayButton.tsx";
import { WalletNotices } from "./WalletNotices.tsx";
import { aboutMinutes, counted, dayWords, dollars } from "./words.ts";

const COUNT = new Intl.NumberFormat("en");

interface Made {
  readonly id: string;
  readonly text: string;
  readonly voiceId: string;
  readonly address: string;
  readonly whole: boolean;
  readonly saved: boolean;
}

const sounds = createStore<readonly Made[]>([], () => {
  for (const { address } of sounds.get()) URL.revokeObjectURL(address);
  showSounds([]);
});

function showSounds(next: readonly Made[]): void {
  sounds.show(next);
  askBeforeLeaving("sounds", next.some(({ saved }) => !saved));
}

function keep(text: string, voiceId: string, parts: readonly Uint8Array[], whole: boolean): void {
  const address = URL.createObjectURL(wavFile(parts, true));
  showSounds([{ id: address, text, voiceId, address, whole, saved: false }, ...sounds.get()]);
}

function noteSaved(id: string): void {
  showSounds(sounds.get().map((each) => (each.id === id ? { ...each, saved: true } : each)));
}

interface Speaker {
  readonly id: string;
  readonly name: string;
  readonly line: string;
}

// spec/console/index.md, "Story: Type words and hear them in my voice / A ready voice can speak at once, and nobody has to make a voice first"
function speakersOf({ voices: own, ready }: VoicesView): readonly Speaker[] {
  return [...own.map(({ id, name }) => ({ id, name, line: "Your own voice" })), ...ready];
}

type Help = "sign in" | "look at the account" | null;

function brokenWords(cost: number | null, some: boolean): string {
  const what = some ? "The sound broke off before its end." : "No sound arrived.";
  if (cost === 0) return `${what} Nothing was charged for it. Try again.`;
  const charged = cost === null ? "We can't see yet if it was charged." : `${dollars(cost)} was charged for the part that was made.`;
  return `${what} ${charged}${some ? " What arrived is below." : ""} If you speak this text again, you pay again.`;
}

function fileName(text: string): string {
  const words = text.toLowerCase().normalize("NFKD").match(/[a-z0-9]+/g) ?? [];
  return `${["bluebox", ...words.slice(0, 5)].join("-").slice(0, 60)}.wav`;
}

function MadeRow({ made }: { readonly made: Made }) {
  return (
    <li className="flex flex-col gap-3 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <p className="line-clamp-3 text-lg break-words">{made.text}</p>
      {made.whole ? null : <p className="text-muted-foreground">Only the beginning. The rest did not arrive.</p>}
      <div className="flex flex-wrap gap-2">
        <PlayButton what={made.id} play="Play" onPress={() => void playSound(made.id, made.address)} />
        <Button asChild variant="outline">
          <a href={made.address} download={fileName(made.text)} onClick={() => noteSaved(made.id)}>
            Save the sound file
          </a>
        </Button>
      </div>
    </li>
  );
}

function Writer({ view, money }: { readonly view: VoicesView; readonly money: WalletView }) {
  const textId = useId();
  const voiceId = useId();
  const [text, setText] = useState(() => keptHere("tab closes", "words") ?? "");
  const speakers = speakersOf(view);
  const [chosen, setChosen] = useState(view.speaksUnasked ?? "");
  const [help, setHelp] = useState<Help>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const made = useStore(sounds);
  const work = useWork();
  const now = useStore(speaker);
  const voice = speakers.find(({ id }) => id === chosen) ?? speakers[0];
  const letters = Array.from(text.trim()).length;
  const tooLong = letters > mostLetters;
  const speakingNow = now.what === "live";
  const spokenBefore = made.some((each) => each.text === text.trim() && each.voiceId === voice?.id);

  const speak = () => {
    if (voice === undefined || !maySendText(letters, view.maySpeak, work.busy)) return;
    const words = text.trim();
    const live = playLive("live");
    askBeforeLeaving("sounds", true);
    setHelp(null);
    work.attempt(async () => {
      const reply = await askToSpeak({ text: words, voiceId: voice.id });
      if (!reply.ok && reply.refusal.error !== "NO_ANSWER") {
        stopSound();
        showSounds(sounds.get());
        const { error, message } = reply.refusal;
        if (error !== "SIGN_IN") return error === "PROVIDER_FAILED" ? "That didn't work. Nothing was charged. Try again." : message;
        if (sounds.get().length === 0) account.set({ ok: false, refusal: reply.refusal });
        setHelp("sign in");
        return "You are signed out. Nothing was charged, and your sounds are still here.";
      }
      const parts: Uint8Array[] = [];
      const whole =
        reply.ok &&
        (await readSound(reply.gives, (part) => {
          parts.push(part);
          live.add(part);
        }));
      live.end();
      if (whole && parts.length > 0) {
        keep(words, voice.id, parts, true);
        const left = await callCloud("GET /api/cloud/wallet", {});
        if (left.ok) showWallet(left.gives);
        return "";
      }
      stopSound();
      setLookingUp(true);
      const cost = await lookUpCost(letters, money.lines);
      setLookingUp(false);
      if (cost !== 0 && parts.length > 0) keep(words, voice.id, parts, false);
      else showSounds(sounds.get());
      if (cost === null) setHelp("look at the account");
      return brokenWords(cost, parts.length > 0);
    });
  };

  return (
    <>
      <Panel ariaLabel="Write">
        <label htmlFor={textId} className="sr-only">
          Your words
        </label>
        <Textarea
          id={textId}
          value={text}
          rows={5}
          invalid={tooLong}
          placeholder="Type here. For example: Happy birthday, Grandma!"
          onChange={(event) => {
            setText(event.target.value);
            keepHere("tab closes", "words", event.target.value);
          }}
          className="min-h-44 resize-none text-xl leading-relaxed"
        />
        {tooLong ? (
          <Problem message={`That's a bit long. Keep it under ${COUNT.format(mostLetters)} letters. You have ${COUNT.format(letters)}.`} />
        ) : letters > mostLetters * 0.75 ? (
          <p className="text-muted-foreground">
            {COUNT.format(letters)} of {counted(mostLetters, "letter")}
          </p>
        ) : null}
        {speakers.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={voiceId} className="font-medium">
              Voice
            </label>
            <select
              id={voiceId}
              value={voice?.id}
              onChange={(event) => setChosen(event.target.value)}
              className={cn("h-11 w-full rounded-md border border-input bg-card px-3 text-base", focusRing)}
            >
              {speakers.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <p className="text-muted-foreground">{voice?.line}</p>
          </div>
        ) : null}
        {work.busy || speakingNow ? (
          <div className="flex flex-wrap items-center gap-3">
            <PressButton strong size="lg" busy={!speakingNow} onPress={stopSound}>
              {speakingNow ? "Stop" : now.what === null && made.length === 0 && !lookingUp ? "Getting ready…" : "One moment…"}
            </PressButton>
            {speakingNow ? (
              <p role="status" className="text-muted-foreground">
                Speaking…
              </p>
            ) : lookingUp ? (
              <p role="status" className="text-muted-foreground">
                The sound did not arrive whole. We are looking up what it cost…
              </p>
            ) : (
              <PatientWords first="" later="Still working on it. It plays by itself, so keep this page open." />
            )}
          </div>
        ) : (
          <PressButton strong size="lg" off={!maySendText(letters, view.maySpeak, work.busy)} onPress={speak}>
            Speak it
          </PressButton>
        )}
        <Problem message={work.problem}>
          {help === "sign in" ? (
            <p>
              <NewTabLink href="/sign-in?next=/create">Sign in</NewTabLink>, then come back to this page and press Speak it.
            </p>
          ) : help === "look at the account" ? (
            <p>
              <NewTabLink href="/account">Look at your account</NewTabLink> first. Every charge is listed there.
            </p>
          ) : null}
        </Problem>
        {spokenBefore && !work.busy && work.problem === "" ? (
          <p className="text-muted-foreground">You have this sound already, below. If you speak it again, you pay again.</p>
        ) : null}
        <p className="text-muted-foreground">
          {Plans.aboutMinutes(money.left) === 0 ? "Less than a minute left" : `A${aboutMinutes(money.left).slice(1)} left`}.{" "}
          {made.some(({ saved }) => !saved) ? <NewTabLink href="/plans#more">Get more</NewTabLink> : <a href="/plans#more">Get more</a>}
        </p>
      </Panel>
      {made.length === 0 ? null : (
        <Panel title="Listen and save">
          <p className="text-muted-foreground">Save what you want to keep. It is gone from here when you close this page.</p>
          <ul className="flex flex-col gap-5">
            {made.map((each) => (
              <MadeRow key={each.id} made={each} />
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

function Closed({ money, hasOwn }: { readonly money: WalletView; readonly hasOwn: boolean }) {
  const { plan } = money;
  const usedUp = plan.open && plan.item !== null && Plans.voicesIncluded(plan.item) > 0;
  if (usedUp && money.left > 0) {
    return (
      <Panel>
        <StepTitle>Speaking is closed for a moment</StepTitle>
        <p>{hasOwn ? "Your voice and your minutes are safe." : "Your minutes are safe."} Look again a little later.</p>
        <div>
          <PressButton onPress={voices.reload}>Try again</PressButton>
        </div>
      </Panel>
    );
  }
  return usedUp ? (
    <Panel>
      <StepTitle>You&apos;ve used all your minutes</StepTitle>
      <p>{plan.ending ? `Your plan ends on ${dayWords(plan.paidUntil)}.` : `New minutes come when your plan renews on ${dayWords(plan.paidUntil)}.`} You can also add some now.</p>
      <div>
        <LinkButton href="/plans#more" strong size="lg">
          Get more now
        </LinkButton>
      </div>
    </Panel>
  ) : (
    <Panel>
      <StepTitle>Pick a plan to start typing</StepTitle>
      <p>{hasOwn ? "Your voice is ready. With a plan it says anything you type." : "With a plan, a ready voice says anything you type. You can also make a copy of your own."}</p>
      {Plans.aboutMinutes(Math.max(0, money.left)) === 0 ? null : <p>You still have {aboutMinutes(money.left)}. They wait for you and work again when you have a plan.</p>}
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/plans" strong size="lg">
          See the plans
        </LinkButton>
        <LinkButton href="/dashboard" size="lg">
          Make a call
        </LinkButton>
      </div>
    </Panel>
  );
}

function Create({ view, money, offer }: { readonly view: VoicesView; readonly money: WalletView; readonly offer: OfferView }) {
  const first = firstVoice(view.voices.length, view.ready.length);
  const hasOwn = first === "OwnVoiceSpeaks";
  if (first === "MakesOneFirst") {
    return (
      <Panel>
        <StepTitle>There is no voice here yet</StepTitle>
        <p>Make your own: read a few lines out loud. It takes about 40 seconds. Then come back and type.</p>
        <div>
          <LinkButton href="/voice" strong size="lg">
            Make my voice
          </LinkButton>
        </div>
      </Panel>
    );
  }
  return (
    <>
      <WalletNotices money={money} offer={offer} />
      {view.maySpeak ? (
        <>
          <StepTitle>What should you say?</StepTitle>
          <Lead>
            {hasOwn ? (
              "Type it, and hear it in your own voice."
            ) : (
              <>
                Type it, pick a voice and listen. It can also be <a href="/voice">your own voice</a>.
              </>
            )}
          </Lead>
          <Writer view={view} money={money} />
        </>
      ) : (
        <Closed money={money} hasOwn={hasOwn} />
      )}
    </>
  );
}

export default function CreatePage() {
  return (
    <Page at="/create">
      <section aria-label="Create" data-story='spec/console/index.md, "Story: Type words and hear them in my voice"' className="flex flex-col gap-6">
        <SignedIn next="/create">
          {(_, offer) => (
            <Loaded from={voices} next="/create">
              {(view) => (
                <Loaded from={wallet} next="/create">
                  {(money) => <Create view={view} money={money} offer={offer} />}
                </Loaded>
              )}
            </Loaded>
          )}
        </SignedIn>
      </section>
    </Page>
  );
}
