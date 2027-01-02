import { describe, expect, test } from "vitest";
import { aboutTheLaw, readJson, readPages } from "../build.mjs";

interface Rules {
  readonly words: readonly { readonly never: string; readonly why: string }[];
  readonly law: { readonly names: string; readonly rules: string; readonly flat: string; readonly notAdvice: string; readonly why: string };
}

const { law, words } = readJson("claims.json") as Rules;
const facts = { theirs: { "fcc-ai-voice": { say: "February 8, 2024" } } };
const saidOf = (body: string, lead?: string) => aboutTheLaw({ lead, body }, facts, law);
const SOURCED = "The law wants consent before an AI voice calls a cell phone{{^fcc-ai-voice}}.";
const NOT_ADVICE = "This page is not advice from a lawyer.";

describe("What a page may say about the law without a lawyer", () => {
  test("A statement about the law with its source, on a page that says it is not advice from a lawyer, passes", () => {
    expect(saidOf(`${SOURCED}\n\n${NOT_ADVICE}`)).toEqual([]);
    expect(saidOf(`On {{fcc-ai-voice}} the FCC said that AI voices need consent. We are not lawyers.`)).toEqual([]);
  });

  test("The same statement without that sentence is refused", () => {
    const said = saidOf(SOURCED);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("not advice from a lawyer");
  });

  test("A statement about the law that names no source is refused, also when the fact it names does not exist", () => {
    for (const body of ["Calling strangers with an AI is against the rules.", "The FTC bars sales calls at night.", "The court struck the rule down{{^no-such-fact}}.", `${SOURCED}\n\nIt is illegal in Florida.`]) {
      const said = saidOf(`${body}\n\n${NOT_ADVICE}`);
      expect([body, said.length, said[0]?.includes("names no source")]).toEqual([body, 1, true]);
    }
    expect(saidOf("The law allows it.", "A lead.")).toHaveLength(2);
  });

  test("A page that says nothing about the law needs neither, and a headline or a question is no statement", () => {
    expect(saidOf("Call the dentist. Your head fills the pause with a full court case. Ask a lawyer.")).toEqual([]);
    expect(saidOf("## Is it legal?\n\nQ: Is AI cold calling illegal?\nA: Ask somebody who knows.")).toEqual([]);
  });

  test("The flat promise that it is legal stays forbidden, and no article waits for a lawyer any more", () => {
    const flat = words.filter(({ never }) => new RegExp(never, "iu").test("It is completely legal"));
    expect(flat).toHaveLength(1);
    expect(flat[0]?.why).toContain("not advice from a lawyer");
    for (const page of readPages() as unknown as readonly { readonly file: string; readonly needs: readonly string[]; readonly lead?: string; readonly body: string }[]) {
      expect([page.file, page.needs.includes("lawyerReadOn")]).toEqual([page.file, false]);
      expect([page.file, aboutTheLaw(page, readJson("facts.json"), law)]).toEqual([page.file, []]);
    }
  });
});
