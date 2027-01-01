// spec/cloud/voices.md, "Story: Speak with my own copied voice / The ready voices are equally loud"
const SAMPLE_BYTES = 2;
const LOUDEST = 32_767;
const QUIETEST = -32_768;
const TENTHS_OF_A_DECIBEL_IN_TEN_TIMES = 200;

/** @throws {never} */
export function madeLouderBy(tenthsOfADecibel: number): (part: Uint8Array) => Uint8Array {
  if (tenthsOfADecibel === 0) return (part) => part;
  const times = 10 ** (tenthsOfADecibel / TENTHS_OF_A_DECIBEL_IN_TEN_TIMES);
  let half: Uint8Array = new Uint8Array(0);
  return (part) => {
    const all = new Uint8Array(half.byteLength + part.byteLength);
    all.set(half);
    all.set(part, half.byteLength);
    const whole = all.byteLength - (all.byteLength % SAMPLE_BYTES);
    const samples = new DataView(all.buffer);
    for (let at = 0; at < whole; at += SAMPLE_BYTES) {
      samples.setInt16(at, Math.max(QUIETEST, Math.min(LOUDEST, Math.round(samples.getInt16(at, true) * times))), true);
    }
    half = all.slice(whole);
    return all.subarray(0, whole);
  };
}
