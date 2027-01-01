import process from "node:process";

const GIVE_UP = "\u0003";
const ERASE = /[\u007f\b]/;
const ENTER = /[\r\n]/;
const ARROWS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z~]`, "g");
const MOST_LETTERS = 1_000;

export class Problem extends Error {}

export function openTerminal() {
  const secrets = new Set();
  const clean = (text) => [...secrets].reduce((shown, secret) => shown.replaceAll(secret, "[your key]"), String(text));
  const write = (text) => process.stdout.write(clean(text));

  const read = (question, isHidden) => {
    const { stdin } = process;
    if (!stdin.isTTY) throw new Problem("Run this in a terminal window, so that your keys stay hidden.");
    return new Promise((done, failed) => {
      let typed = "";
      const finish = (end) => {
        stdin.off("data", take);
        stdin.setRawMode(false);
        stdin.pause();
        process.stdout.write("\n");
        end();
      };
      const take = (chunk) => {
        for (const letter of chunk.toString("utf8").replace(ARROWS, "")) {
          if (letter === GIVE_UP) {
            finish(() => failed(new Problem("You stopped it.")));
            return;
          }
          if (ENTER.test(letter)) {
            finish(() => done(typed.trim()));
            return;
          }
          if (ERASE.test(letter)) {
            if (!isHidden && typed !== "") process.stdout.write("\b \b");
            typed = typed.slice(0, -1);
          } else if (letter >= " " && typed.length < MOST_LETTERS) {
            typed += letter;
            if (!isHidden) process.stdout.write(letter);
          }
        }
      };
      stdin.setRawMode(true);
      write(question);
      stdin.on("data", take);
      stdin.resume();
    });
  };

  return {
    keep: (secret) => secrets.add(secret),
    clean,
    write,
    say: (text = "") => write(`${text}\n`),
    ask: (question) => read(`${question} `, false),
    askHidden: (question) => read(`${question} (nothing is shown): `, true),
    askYes: async (question) => /^y(?:es)?$/i.test(await read(`${question} Type yes or no: `, false)),
  };
}
