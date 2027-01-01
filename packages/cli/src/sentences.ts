// spec/voice/index.md, "Story: Speak, listen and think with my own Bluebox key"
const HANG_UP_MARK = /\[END_CALL\]/gi;
const HANG_UP_MARK_LETTERS = "[END_CALL]";
const SENTENCE_END = /[.!?…]+["')\]]*(?=\s)/g;
const NOT_AN_END = /(?:^|[\s.(])(?:mr|mrs|ms|dr|st|vs|no|[a-z])\.$/i;
const SHORTEST_START = 12;
const MOST_LETTERS = 400;
const SAYS_BYE = /\b(?:good ?bye|bye(?:[ -]bye)?)[.!]*$/i;

export interface SentenceCutter {
  readonly add: (text: string) => void;
  readonly finish: () => { readonly spoken: string; readonly endCall: boolean };
}

function plain(text: string): string {
  return text.replace(/[*_`~#]/g, "").replace(/,\s*\./g, ".").replace(/\s+/g, " ").trim();
}

function withoutHalfMark(text: string): string {
  const at = text.lastIndexOf("[");
  return at >= 0 && HANG_UP_MARK_LETTERS.startsWith(text.slice(at).toUpperCase()) ? text.slice(0, at) : text;
}

export function createSentenceCutter(onSentence: (sentence: string) => void, onlyWhatMayBeSaid: (sentence: string) => string = (sentence) => sentence): SentenceCutter {
  let waiting = "";
  let endCall = false;
  const said: string[] = [];

  const say = (text: string) => {
    const sentence = onlyWhatMayBeSaid(plain(text));
    if (!/[\p{L}\p{N}]/u.test(sentence) || said.join(" ").length >= MOST_LETTERS) return;
    said.push(sentence);
    onSentence(sentence);
  };

  const cutOne = (): boolean => {
    const ready = withoutHalfMark(waiting);
    for (const end of ready.matchAll(SENTENCE_END)) {
      const stop = end.index + end[0].length;
      const start = ready.slice(0, stop);
      if (plain(start).length < SHORTEST_START || NOT_AN_END.test(start)) continue;
      waiting = waiting.slice(stop);
      say(start);
      return true;
    }
    return false;
  };

  return {
    add: (text) => {
      waiting = `${waiting}${text}`.replace(HANG_UP_MARK, () => {
        endCall = true;
        return " ";
      });
      while (cutOne());
    },
    finish: () => {
      say(withoutHalfMark(waiting));
      waiting = "";
      const spoken = said.join(" ");
      return { spoken, endCall: SAYS_BYE.test(spoken) || (endCall && !spoken.endsWith("?")) };
    },
  };
}
