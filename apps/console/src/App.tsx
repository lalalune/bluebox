import { Alert } from "@repo/ui";
import { Component, lazy, Suspense, type ReactNode } from "react";
import { LinkButton, PressButton } from "./cloud/parts.tsx";
import { AppShell, Panel } from "./components/shared.tsx";
import { HomePage } from "./HomePage.tsx";
import { pageAt } from "./pages.ts";

const LazyConsolePage = lazy(() => import("./ConsolePage.tsx"));

function readAddress(initialPath?: string): URL {
  const { origin } = window.location;
  return new URL(initialPath ?? window.location.href, origin === "null" ? "http://127.0.0.1:4290" : origin);
}

function LoadingFallback({ what }: { readonly what: string }) {
  return (
    <AppShell nav={null}>
      <main className="mx-auto max-w-2xl px-4 pt-10 pb-20 sm:px-6">
        <h1 className="text-xl font-semibold">{what}</h1>
      </main>
    </AppShell>
  );
}

interface ErrorBoundaryState {
  readonly error: Error | null;
}

class PageErrorBoundary extends Component<{ readonly children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error("Something went wrong on this page.") };
  }

  override render() {
    if (this.state.error !== null) {
      return (
        <AppShell nav={null}>
          <main className="mx-auto max-w-2xl px-4 pt-10 pb-20 sm:px-6">
            <Panel ariaLabel="That did not work">
              <h1 className="text-2xl font-semibold tracking-tight">This page did not load</h1>
              <p>Check your connection, then try again.</p>
              <Alert variant="destructive">{this.state.error.message}</Alert>
              <div className="flex flex-wrap gap-2">
                <PressButton strong onPress={() => window.location.reload()}>
                  Try again
                </PressButton>
                <LinkButton href="/">Back to the start</LinkButton>
              </div>
            </Panel>
          </main>
        </AppShell>
      );
    }
    return this.props.children;
  }
}

function pageFor(address: URL): ReactNode {
  if (address.pathname.split("/")[1] === "console") {
    return (
      <Suspense fallback={<LoadingFallback what="Loading Bluebox Control Panel…" />}>
        <LazyConsolePage />
      </Suspense>
    );
  }
  const entry = pageAt(address.pathname);
  return entry === undefined ? (
    <HomePage />
  ) : (
    <Suspense fallback={<LoadingFallback what="Loading…" />}>
      <entry.Page address={address} />
    </Suspense>
  );
}

export function App({ initialPath }: { readonly initialPath?: string }) {
  return <PageErrorBoundary>{pageFor(readAddress(initialPath))}</PageErrorBoundary>;
}
