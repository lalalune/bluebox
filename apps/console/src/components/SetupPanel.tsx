import { isRecord } from "@bluebox/core";
import { Alert, Button, cn } from "@repo/ui";
import { useRef, useState, useSyncExternalStore } from "react";
import { consoleHeaders } from "../consoleKey.ts";
import { withTimeout } from "../timeout.ts";
import { extractErrorMessage } from "../useConsole.ts";

type SetupSettingsPane = "accessibility" | "contacts" | "microphone" | "audio" | "reveal-helper";

interface SetupCheckItem {
  readonly id: string;
  readonly layer: "phone-carrier" | "phone-mac" | "voice" | "brain";
  readonly label: string;
  readonly status: "ready" | "optional" | "action_needed";
  readonly detail: string;
  readonly settingsPane?: SetupSettingsPane;
}

interface SetupReport {
  readonly platform: string;
  readonly helperAppPath: string;
  readonly helperAppExists: boolean;
  readonly accessibilityTrusted: boolean;
  readonly blackHoleReady: boolean;
  readonly carrierSipReady: boolean;
  readonly carrierStreamsReady: boolean;
  readonly items: readonly SetupCheckItem[];
}

interface SetupStoreState {
  readonly loading: boolean;
  readonly report: SetupReport | null;
  readonly error: string;
}

const VALID_LAYERS = new Set<string>(["phone-carrier", "phone-mac", "voice", "brain"]);
const VALID_STATUSES = new Set<string>(["ready", "optional", "action_needed"]);
const VALID_PANES = new Set<string>(["accessibility", "contacts", "microphone", "audio", "reveal-helper"]);
const SETUP_TIMEOUT_MS = 10_000;
const INITIAL_SETUP_STATE: SetupStoreState = { loading: true, report: null, error: "" };

function isSetupCheckItem(value: unknown): value is SetupCheckItem {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== "string" ||
    typeof value.layer !== "string" ||
    !VALID_LAYERS.has(value.layer) ||
    typeof value.label !== "string" ||
    typeof value.status !== "string" ||
    !VALID_STATUSES.has(value.status) ||
    typeof value.detail !== "string"
  ) {
    return false;
  }
  if (value.settingsPane !== undefined && (typeof value.settingsPane !== "string" || !VALID_PANES.has(value.settingsPane))) {
    return false;
  }
  return true;
}

function isSetupReport(value: unknown): value is SetupReport {
  if (!isRecord(value)) return false;
  return (
    typeof value.platform === "string" &&
    typeof value.helperAppPath === "string" &&
    typeof value.helperAppExists === "boolean" &&
    typeof value.accessibilityTrusted === "boolean" &&
    typeof value.blackHoleReady === "boolean" &&
    typeof value.carrierSipReady === "boolean" &&
    typeof value.carrierStreamsReady === "boolean" &&
    Array.isArray(value.items) &&
    value.items.every(isSetupCheckItem)
  );
}

const setupListeners = new Set<() => void>();
let setupState: SetupStoreState = INITIAL_SETUP_STATE;
let setupSeq = 0;
let setupController: AbortController | null = null;

function emitSetup(next: SetupStoreState) {
  setupState = next;
  for (const listener of setupListeners) {
    listener();
  }
}

function applySetupReport(report: SetupReport): void {
  setupSeq += 1;
  setupController?.abort();
  setupController = null;
  emitSetup({ loading: false, report, error: "" });
}

async function fetchSetupReport(): Promise<SetupReport | null> {
  if (typeof fetch !== "function") {
    emitSetup({ loading: false, report: null, error: "Offline" });
    return null;
  }
  setupSeq += 1;
  const seq = setupSeq;
  setupController?.abort();
  const controller = new AbortController();
  setupController = controller;
  emitSetup({ loading: true, report: setupState.report, error: "" });
  try {
    const res = await fetch("/api/console/setup", {
      headers: { accept: "application/json", ...consoleHeaders() },
      signal: withTimeout(controller.signal, SETUP_TIMEOUT_MS) ?? null,
    });
    if (seq !== setupSeq) return null;
    const payload = (await res.json().catch(() => null)) as unknown;
    if (seq !== setupSeq) return null;
    if (!res.ok) {
      emitSetup({
        loading: false,
        report: setupState.report,
        error: extractErrorMessage(payload, `HTTP ${String(res.status)}`),
      });
      return null;
    }
    if (!isSetupReport(payload)) {
      emitSetup({ loading: false, report: setupState.report, error: "Daemon returned an invalid setup report." });
      return null;
    }
    emitSetup({ loading: false, report: payload, error: "" });
    return payload;
  } catch {
    if (seq !== setupSeq) return null;
    emitSetup({ loading: false, report: setupState.report, error: "Could not look at the setup of this Mac" });
    return null;
  } finally {
    if (setupController === controller) {
      setupController = null;
    }
  }
}

function subscribeSetup(listener: () => void): () => void {
  setupListeners.add(listener);
  if (setupListeners.size === 1) {
    void fetchSetupReport();
  }
  return () => {
    setupListeners.delete(listener);
    if (setupListeners.size === 0) {
      setupSeq += 1;
      setupController?.abort();
      setupController = null;
      setupState = INITIAL_SETUP_STATE;
    }
  };
}

function getSetupSnapshot(): SetupStoreState {
  return setupState;
}

function statusPillLabel(status: SetupCheckItem["status"]): string {
  if (status === "ready") return "OK";
  if (status === "action_needed") return "Needed";
  return "Optional";
}

function isPointerOutsideDialog(dialog: HTMLDialogElement, clientX: number, clientY: number): boolean {
  const rect = dialog.getBoundingClientRect();
  return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
}

function AccessibilityGuideDialog({
  dialogRef,
  accessibilityGranted,
  busyPane,
  onOpenPane,
  onCheckStatus,
}: {
  readonly dialogRef: React.RefObject<HTMLDialogElement | null>;
  readonly accessibilityGranted: boolean;
  readonly busyPane: string;
  readonly onOpenPane: (pane: SetupSettingsPane) => Promise<void>;
  readonly onCheckStatus: () => Promise<void>;
}) {
  const pressedOutsideRef = useRef(false);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="accessibility-guide-title"
      data-look="guide"
      className="rounded-xl border border-border bg-card text-card-foreground shadow-lg"
      {...({ closedby: "any" } as Record<string, string>)}
      onPointerDown={(e) => {
        if (typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype) return;
        const el = dialogRef.current;
        pressedOutsideRef.current = el !== null && isPointerOutsideDialog(el, e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype) return;
        const el = dialogRef.current;
        if (pressedOutsideRef.current && el !== null && isPointerOutsideDialog(el, e.clientX, e.clientY)) {
          el.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div>
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="accessibility-guide-title" className="text-lg font-semibold">
              Enable BlueboxHelper
            </h2>
            <form method="dialog">
              <Button type="submit" size="sm" variant="ghost" aria-label="Close Accessibility guide">
                Close
              </Button>
            </form>
          </div>
          {accessibilityGranted ? (
            <div role="status" className="rounded-md border border-border bg-card p-3 text-sm font-semibold text-foreground">
              BlueboxHelper is enabled — hands-free Mac Continuity is ready.
            </div>
          ) : (
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-foreground">
              <li>Click <strong>Open Accessibility</strong> below to open Privacy &amp; Security.</li>
              <li>Toggle <strong>BlueboxHelper</strong> ON (if not listed yet, click <strong>Reveal in Finder</strong> and drag it into the list).</li>
              <li>Click <strong>Check Status</strong> to confirm.</li>
            </ol>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                autoFocus size="sm" variant="primary"
                disabled={busyPane === "accessibility"}
                onClick={() => void onOpenPane("accessibility")}
              >
                {busyPane === "accessibility" ? "Opening…" : "1. Open Accessibility"}
              </Button>
              <Button size="sm" variant="outline"
                disabled={busyPane === "reveal-helper"}
                onClick={() => void onOpenPane("reveal-helper")}
              >
                2. Reveal in Finder
              </Button>
              <Button size="sm" variant="outline"
                onClick={() => void onCheckStatus()}
              >
                3. Check Status
              </Button>
            </div>
            <form method="dialog">
              <Button type="submit" size="sm" variant="outline">
                Done
              </Button>
            </form>
          </div>
        </div>
      </div>
    </dialog>
  );
}

export function SetupPanel() {
  const { loading, report, error } = useSyncExternalStore(subscribeSetup, getSetupSnapshot, getSetupSnapshot);
  const [notice, setNotice] = useState("");
  const [busyPane, setBusyPane] = useState<string>("");
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const openPane = async (pane: SetupSettingsPane) => {
    setBusyPane(pane);
    setNotice("");
    const controller = new AbortController();
    try {
      const res = await fetch("/api/console/setup/open", {
        method: "POST",
        headers: { "content-type": "application/json", ...consoleHeaders() },
        body: JSON.stringify({ pane }),
        signal: withTimeout(controller.signal, SETUP_TIMEOUT_MS) ?? null,
      });
      const payload = (await res.json().catch(() => null)) as unknown;
      if (!res.ok) {
        setNotice(extractErrorMessage(payload, `Could not open ${pane} settings (HTTP ${String(res.status)})`));
        return;
      }
      if (isRecord(payload) && isSetupReport(payload.report)) {
        applySetupReport(payload.report);
      }
      const openedDetail =
        isRecord(payload) && isRecord(payload.opened) && typeof payload.opened.detail === "string"
          ? payload.opened.detail
          : undefined;
      setNotice(openedDetail ?? `Opened ${pane} settings.`);
    } catch {
      setNotice(`Could not open ${pane} settings.`);
    } finally {
      setBusyPane("");
    }
  };

  const openAccessibilityGuide = () => {
    const dlg = dialogRef.current;
    if (dlg === null) return;
    if (typeof dlg.showModal === "function") {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute("open", "");
    }
  };

  const checkAccessibilityStatus = async () => {
    const updated = await fetchSetupReport();
    if (updated?.accessibilityTrusted) {
      setNotice("BlueboxHelper Accessibility is ON — hands-free Mac Continuity is ready!");
    } else {
      setNotice("Still waiting — drag BlueboxHelper.app into Accessibility and toggle it ON.");
    }
  };

  const accessibilityGranted = Boolean(report?.accessibilityTrusted);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          The voice, the listening and the thinking come from the Bluebox service and need no permission on this Mac. Carrier SIP needs none either. Calls from this Mac need the toggles below, so Bluebox can also hang up for you.
        </p>
        <Button size="sm" variant="outline"
          onClick={() => void fetchSetupReport()}
        >
          Refresh
        </Button>
      </div>

      {notice !== "" ? (
        <div role="status" className="rounded-md border border-border bg-secondary px-3 py-2 font-mono text-xs text-foreground">
          {notice}
        </div>
      ) : null}

      {error !== "" ? (
        <Alert variant="destructive">{error}</Alert>
      ) : loading && report === null ? (
        <div role="status" className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">
          Checking the setup of this Mac…
        </div>
      ) : report !== null ? (
        <div className="flex flex-col gap-2.5">
          {report.items.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span
                   
                    className={cn(
                      "rounded-sm border border-border px-1.5 py-0.5 font-mono text-xs",
                      item.status === "ready" ? "bg-foreground text-card" : "bg-secondary text-foreground",
                    )}
                  >
                    {statusPillLabel(item.status)}
                  </span>
                  <span className="text-sm font-semibold text-foreground">{item.label}</span>
                </div>
                <span className="text-xs text-muted-foreground">{item.detail}</span>
              </div>

              {item.settingsPane === "accessibility" ? (
                <Button size="sm" variant="outline"
                  onClick={openAccessibilityGuide}
                >
                  {accessibilityGranted ? "Guide" : "Enable…"}
                </Button>
              ) : item.settingsPane ? (
                <Button size="sm" variant="outline"
                  disabled={busyPane === item.settingsPane}
                  onClick={() => {
                    if (item.settingsPane !== undefined) {
                      void openPane(item.settingsPane);
                    }
                  }}
                >
                  {busyPane === item.settingsPane ? "Opening…" : "Open Settings"}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="border-t border-border pt-3">
        <pre
         
          className="overflow-x-auto rounded-md border border-border bg-secondary p-3 text-xs text-foreground"
        >
          <code>{`# Live Voice Mode for ANY agent or CLI (zero phone call)
pnpm bluebox talk --cmd "claude -p"

# Carrier SIP (Telnyx, Twilio SIP, VoIP.ms, SignalWire)
BLUEBOX_SIP_HOST=sip.telnyx.com BLUEBOX_SIP_USER=... BLUEBOX_SIP_PASSWORD=... \\
  pnpm bluebox call live --mode Carrier --to +14155550101`}</code>
        </pre>
      </div>

      <AccessibilityGuideDialog
        dialogRef={dialogRef}
        accessibilityGranted={accessibilityGranted}
        busyPane={busyPane}
        onOpenPane={openPane}
        onCheckStatus={checkAccessibilityStatus}
      />
    </div>
  );
}
