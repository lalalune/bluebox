// spec/console/index.md, "Story: Type words and hear them in my voice"
import { useResource } from "../resource.ts";
import { longWait } from "../voice/patience.ts";
import { speaker, stopSound } from "../voice/speaker.ts";
import { useStore } from "../voice/store.ts";
import { PressButton, Problem } from "./parts.tsx";

export function PatientWords({ first, later }: { readonly first: string; readonly later: string }) {
  const long = useResource(longWait);
  return (
    <p role="status" className="w-full text-muted-foreground">
      {long ? later : first}
    </p>
  );
}

export function PlayButton({
  what,
  strong = false,
  size = "md",
  play,
  onPress,
}: {
  readonly what: string;
  readonly strong?: boolean;
  readonly size?: "sm" | "md" | "lg";
  readonly play: string;
  readonly onPress: () => void;
}) {
  const now = useStore(speaker);
  const on = now.what === what;
  const waiting = now.waiting === what;
  return (
    <>
      <PressButton strong={strong} size={size} busy={waiting} onPress={on ? stopSound : onPress}>
        {waiting ? null : (
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0 fill-current">
            {on ? <rect x="3" y="3" width="10" height="10" rx="1.5" /> : <path d="M4 2.6v10.8c0 .6.7 1 1.2.7l8.4-5.4a.8.8 0 0 0 0-1.4L5.2 1.9A.8.8 0 0 0 4 2.6Z" />}
          </svg>
        )}
        {waiting ? "Getting it ready…" : on ? "Stop" : play}
      </PressButton>
      {waiting ? (
        <PatientWords
          first="It plays by itself in a moment."
          later="Still working on it. The first time can take half a minute. It plays by itself, so keep this page open."
        />
      ) : null}
      {now.failed === what ? <Problem message="We could not play this. Check the sound on your device, then try again." /> : null}
    </>
  );
}
