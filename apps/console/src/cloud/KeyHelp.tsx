// spec/cloud/voices.md, "Story: Speak with my own copied voice"
import { cn, focusRing } from "@repo/ui";
import { KEY_LINE } from "../commands.ts";
import { Command } from "./parts.tsx";
import { SPEECH_API_SHOWN, SPEECH_LIMITS } from "./words.ts";

export function CodeExamples({ origin }: { readonly origin: string }) {
  const key = '-H "Authorization: Bearer YOUR_KEY"';
  const json = '-H "Content-Type: application/json"';
  return (
    <div className="flex flex-col items-start gap-4">
      <p>
        Send your key with each request to <code className="font-mono text-sm wrap-anywhere">{origin}/v1</code>. Put your key in place of YOUR_KEY.
      </p>
      <Command name="Say something in your voice" text={`curl ${origin}/v1/audio/speech ${key} ${json} \\\n  -d '{"input": "Hello"}' -o hello.wav`} />
      <Command name="See your voices" text={`curl ${origin}/v1/voices ${key}`} />
      <Command name="Turn a sound file into text" text={`curl ${origin}/v1/audio/transcriptions ${key} -F file=@hello.wav`} />
      <p>
        Without <code className="font-mono text-sm">voice</code> your newest voice speaks. For sound that starts at once, add{" "}
        <code className="font-mono text-sm">&quot;response_format&quot;: &quot;pcm&quot;</code>: you get 16-bit mono at 24,000 samples a second. Programs written for
        Cartesia can use <code className="font-mono text-sm">/tts/bytes</code>.
      </p>
      <p>{SPEECH_LIMITS}</p>
    </div>
  );
}

export function KeyHelp({ open }: { readonly open: boolean }) {
  return (
    <details open={open} className="rounded-lg border border-border p-4">
      <summary className={cn("cursor-pointer rounded-md font-semibold", focusRing)}>How to use a key</summary>
      <div className="flex flex-col gap-4 pt-4">
        <p>Run this in the app Terminal on your Mac, and paste the key when it asks:</p>
        <Command name="Enter your key" text={KEY_LINE} />
        <p>
          Then Bluebox on your Mac speaks, listens and answers with your account. If it is not there yet, start with <a href="/run">all the steps</a>.
        </p>
        {SPEECH_API_SHOWN ? <CodeExamples origin={window.location.origin} /> : null}
      </div>
    </details>
  );
}
