// spec/console/index.md, "Story: Make my own voice in the browser"
type Until = "tab closes" | "signed out";

const OURS = "bluebox.";

function storage(until: Until): Storage {
  return until === "tab closes" ? window.sessionStorage : window.localStorage;
}

export function keepHere(until: Until, name: string, value: string | null): void {
  try {
    if (value === null) storage(until).removeItem(`${OURS}${name}`);
    else storage(until).setItem(`${OURS}${name}`, value);
  } catch {
    return;
  }
}

export function keptHere(until: Until, name: string): string | null {
  try {
    return storage(until).getItem(`${OURS}${name}`);
  } catch {
    return null;
  }
}

export function forgetWhatIsKeptHere(): void {
  for (const until of ["tab closes", "signed out"] as const) {
    try {
      for (const name of Object.keys(storage(until))) {
        if (name.startsWith(OURS)) storage(until).removeItem(name);
      }
    } catch {
      continue;
    }
  }
}
