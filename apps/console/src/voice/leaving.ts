// spec/console/index.md, "Story: Make my own voice in the browser"
const atRisk = new Set<"recording" | "sounds">();

function ask(event: BeforeUnloadEvent): void {
  event.preventDefault();
}

export function askBeforeLeaving(what: "recording" | "sounds", wouldBeLost: boolean): void {
  if (wouldBeLost) atRisk.add(what);
  else atRisk.delete(what);
  if (atRisk.size > 0) window.addEventListener("beforeunload", ask);
  else window.removeEventListener("beforeunload", ask);
}
