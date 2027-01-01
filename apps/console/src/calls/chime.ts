// spec/console/calls.md, "Story: Call somebody from my own phone / The page never says that a call is over before the line is closed"
import { SOUND_RATE, toPcm, wavFile } from "../voice/sound.ts";
import { playSound } from "../voice/speaker.ts";

const TONES = [659, 880] as const;
const TONE_SECONDS = 0.35;
const LOUD = 0.25;

function chime(): Blob {
  const samples = TONES.flatMap((tone) =>
    Array.from({ length: Math.round(SOUND_RATE * TONE_SECONDS) }, (_, at) => LOUD * Math.exp((-6 * at) / (SOUND_RATE * TONE_SECONDS)) * Math.sin((2 * Math.PI * tone * at) / SOUND_RATE)),
  );
  return wavFile([toPcm(new Float32Array(samples))], false);
}

export async function ring(): Promise<void> {
  await playSound("the answer is there", URL.createObjectURL(chime()));
}
