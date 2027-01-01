// spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out / The Call window of the Mac is pressed only for the number of this call, and waits no longer than a minute"
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const SOURCE = path.resolve(import.meta.dirname, "../native/bluebox-phone-ui.swift");
const NUMBER = "+14155550142";
const SHOWN = "+1 (415) 555-0142";
const onMac = describe.skipIf(process.platform !== "darwin" || spawnSync("swiftc", ["--version"]).status !== 0);

interface Element {
  readonly role: string;
  readonly title?: string;
  readonly value?: string;
  readonly description?: string;
  readonly identifier?: string;
  readonly actions?: readonly string[];
  readonly children?: readonly Element[];
}

const group = (children: readonly Element[], more: Partial<Element> = {}): Element => ({ role: "AXGroup", ...more, children });
const button = (description: string): Element => ({ role: "AXButton", description });
const text = (value: string): Element => ({ role: "AXStaticText", value });
const wrapped = (number: string) => `\u202D${number}\u202C`;

function windowOfToday(number: string, words = "Click to Call", call = "Call", cancel = "Cancel"): Element {
  return group(
    [group([{ role: "AXImage", description: "Phone", identifier: "AvatarView" }, { role: "AXGroup", description: `${wrapped(number)}, ${words}` }, button(call), button(cancel)])],
    { identifier: "FACETIME_NOTIFICATION" },
  );
}

const windowOfBefore = (number: string): Element =>
  group([text(wrapped(number)), text("Click to Call"), { role: "AXButton", title: "Call" }], { actions: ["AXPress", "Name:Close\nTarget:0x0\nSelector:(null)"] });

const messageFrom = (number: string): Element => group([text(number), text("See you at seven"), button("Reply"), button("Mark as Read"), button("Close")]);

onMac('the helper reads the Call window of macOS and presses only the right one (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
  let dir = "";

  const ask = (elements: readonly Element[], ...args: readonly string[]) => {
    const file = path.join(dir, "windows.json");
    fs.writeFileSync(file, JSON.stringify({ windows: [{ bundleId: "com.apple.notificationcenterui", root: { role: "AXWindow", children: [{ role: "AXScrollArea", children: elements }] } }] }));
    return JSON.parse(spawnSync(path.join(dir, "helper"), [...args, "--pretend", file], { encoding: "utf8" }).stdout) as {
      readonly ok: boolean;
      readonly error?: string;
      readonly hint?: string;
      readonly pressed?: { readonly title: string; readonly description: string };
      readonly closed?: readonly { readonly title: string; readonly description: string }[];
      readonly popUps?: readonly unknown[];
      readonly buttons?: readonly { readonly description: string; readonly clickToCall: boolean }[];
    };
  };
  const pressCall = (elements: readonly Element[], number = NUMBER) => ask(elements, "press", "--action", "call", "--number", number);
  const takeAway = (elements: readonly Element[], number = NUMBER) => ask(elements, "press", "--action", "dismiss", "--number", number);

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluebox-helper-test-"));
    execFileSync("swiftc", ["-Onone", SOURCE, "-o", path.join(dir, "helper")], { stdio: "inherit" });
  }, 300_000);

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('the window of today, whose words stand in descriptions, is seen, pressed and taken away (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
    const seen = ask([windowOfToday(SHOWN)], "status", "--number", NUMBER);
    expect(seen.popUps).toEqual([{ showsANumber: true, isForThisCall: true, canBePressed: true }]);
    expect(seen.buttons?.map(({ description, clickToCall }) => [description, clickToCall])).toEqual([["Call", true], ["Cancel", true]]);
    expect(pressCall([windowOfToday(SHOWN)])).toMatchObject({ ok: true, pressed: { description: "Call" } });
    expect(takeAway([windowOfToday(SHOWN)])).toMatchObject({ ok: true, closed: [{ description: "Cancel" }] });
  });

  test('the older window with plain texts and a close action still works (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
    expect(pressCall([windowOfBefore("(415) 555-0142")])).toMatchObject({ ok: true, pressed: { title: "Call" } });
    expect(takeAway([windowOfBefore("(415) 555-0142")])).toMatchObject({ ok: true, closed: [{ title: "" }] });
  });

  test('only the digits count: the same number in other clothes is pressed, another one never, and the helper says so (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
    for (const [shown, number] of [
      ["415-555-0142", NUMBER],
      ["+1 415 555 0142", NUMBER],
      ["0151 23456789", "+4915123456789"],
      ["+49 151 23456789", "+4915123456789"],
      ["٠١٥١ ٢٣٤٥٦٧٨٩", "+4915123456789"],
    ] as const) {
      expect(pressCall([windowOfToday(shown)], number), shown).toMatchObject({ ok: true });
    }
    for (const shown of ["+1 (415) 555-0143", "(925) 555-0142", "+44 415 555 0142", "555-0142", "+1 (415) 555-01420"]) {
      expect(pressCall([windowOfToday(shown)]), shown).toMatchObject({ ok: false, error: "another_number", hint: expect.stringContaining("another number") as string });
      expect(takeAway([windowOfToday(shown)]), shown).toMatchObject({ ok: false, error: "button_not_found" });
    }
    expect(ask([windowOfToday(SHOWN)], "press", "--action", "call")).toMatchObject({ ok: false, error: "number_needed" });
    expect(pressCall([windowOfToday("Mom")])).toMatchObject({ ok: false, error: "no_number_shown" });
    expect(takeAway([windowOfToday("Mom")])).toMatchObject({ ok: true });
  });

  test('of two windows the one with this number is pressed, and a message or a missed call is no Call window (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', () => {
    const both = [windowOfToday("+1 (415) 555-0101"), windowOfToday(SHOWN)];
    expect(pressCall(both)).toMatchObject({ ok: true, pressed: { description: "Call" } });
    expect(ask(both, "status", "--number", NUMBER).buttons?.map(({ clickToCall }) => clickToCall)).toEqual([false, false, true, true]);
    const missed = group([text("Missed Call"), text(SHOWN), button("Call Back")]);
    const shortMessage = group([text(SHOWN), text("See you at seven"), button("Reply"), button("Close")]);
    for (const other of [messageFrom(SHOWN), shortMessage, missed]) {
      expect(pressCall([other])).toMatchObject({ ok: false, error: "button_not_found" });
      expect(pressCall([other, windowOfToday(SHOWN)])).toMatchObject({ ok: true, pressed: { description: "Call" } });
    }
    const silentWindow = group([text(SHOWN), text("Click to Call")]);
    expect(pressCall([silentWindow, group([text("Missed Call"), text("Mom"), button("Call Back")])])).toMatchObject({ ok: false });
    const somebodyCalls = group([group([{ role: "AXGroup", description: wrapped(SHOWN) }, button("Decline"), button("Accept")])], { identifier: "FACETIME_NOTIFICATION" });
    expect(pressCall([somebodyCalls])).toMatchObject({ ok: false, error: "button_not_found" });
  });

  test.each([
    ["Zum Anrufen klicken", "Anrufen", "Abbrechen"],
    ["Cliquez pour appeler", "Appeler", "Annuler"],
    ["Haz clic para llamar", "Llamar", "Cancelar"],
    ["クリックして発信", "発信", "キャンセル"],
    ["Smelltu til að hringja", "Hringja", "Hætta við"],
  ])('in another language it is known by its shape and number: %s (spec/call/index.md, "Story: Hear at once who calls and why, and read in one sentence what came out")', (words, call, cancel) => {
    expect(pressCall([windowOfToday(SHOWN, words, call, cancel)])).toMatchObject({ ok: true, pressed: { description: call } });
    expect(takeAway([windowOfToday(SHOWN, words, call, cancel)])).toMatchObject({ ok: true, closed: [{ description: cancel }] });
    expect(pressCall([windowOfToday("+1 (415) 555-0101", words, call, cancel)])).toMatchObject({ ok: false, error: "another_number" });
    const [withoutMark = group([])] = windowOfToday(SHOWN, words, call, cancel).children ?? [];
    expect(pressCall([withoutMark])).toMatchObject({ ok: true, pressed: { description: call } });
  });

  test('End is pressed as before, and a Call window has no End (spec/call/index.md, "Story: Gate recording persistence on consent and terminate or kill calls safely")', () => {
    expect(ask([group([button("Mute"), button("End")])], "press", "--action", "end", "--number", NUMBER)).toMatchObject({ ok: true, pressed: { description: "End" } });
    expect(ask([windowOfToday(SHOWN)], "press", "--action", "end", "--number", NUMBER)).toMatchObject({ ok: false, error: "button_not_found" });
  });
});
