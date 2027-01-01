import { cn, focusRing } from "@repo/ui";
import type { ReactNode } from "react";

export function BlueboxMark({ className }: { readonly className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 32 32" className={className}>
      <rect x="2" y="2" width="28" height="28" rx="8" className="fill-primary" />
      {[10, 16, 22].flatMap((y) =>
        [10, 16, 22].map((x) => <circle key={`${String(x)}-${String(y)}`} cx={x} cy={y} r="1.9" className="fill-primary-foreground" />),
      )}
    </svg>
  );
}

export function Panel({
  title,
  ariaLabel = title,
  id,
  className,
  onShown,
  children,
}: {
  readonly title?: string;
  readonly ariaLabel?: string | undefined;
  readonly id?: string;
  readonly className?: string;
  readonly onShown?: ((panel: HTMLElement | null) => void) | undefined;
  readonly children: ReactNode;
}) {
  return (
    <section
      ref={onShown}
      id={id}
      aria-label={ariaLabel}
      className={cn(
        "flex min-w-0 scroll-mt-20 flex-col gap-4 rounded-xl border border-border bg-card p-[min(1.25rem,6.25vw)] text-card-foreground shadow-sm sm:p-7",
        className,
      )}
    >
      {title === undefined ? null : <h2 className="text-xl font-semibold tracking-tight">{title}</h2>}
      {children}
    </section>
  );
}

export function NavLink({ href, here = false, children }: { readonly href: string; readonly here?: boolean; readonly children: ReactNode }) {
  return (
    <a
      href={href}
      aria-current={here ? "page" : undefined}
      className={cn(
        "inline-flex min-h-11 items-center rounded-md px-2 font-medium whitespace-nowrap text-muted-foreground no-underline hover:text-foreground sm:px-3.5",
        "aria-[current=page]:text-foreground",
        focusRing,
      )}
    >
      {children}
    </a>
  );
}

const FOOTER: readonly (readonly [string, string])[] = [
  ["/plans", "Pricing"],
  ["/terms", "Terms"],
  ["/privacy", "Privacy"],
  ["/developers", "For developers"],
];

export function AppShell({ nav, help, children }: { readonly nav: ReactNode; readonly help?: string | null; readonly children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col text-foreground">
      <header className="sticky top-0 z-30 w-full border-b border-border bg-background max-[19.9rem]:static">
        <div className="mx-auto flex min-h-16 max-w-5xl items-center gap-x-1 px-[min(1rem,5vw)] sm:px-6">
          <div className="flex min-w-7 flex-1">
            <a
              href="/"
              aria-label="bluebox Home"
              className={cn("flex h-11 flex-wrap content-start gap-x-2 overflow-hidden rounded-md text-lg font-semibold tracking-tight text-foreground no-underline", focusRing)}
            >
              <BlueboxMark className="h-11 w-7 shrink-0" />
              <span className="flex h-11 items-center">bluebox</span>
            </a>
          </div>
          <nav aria-label="Main" className="-mr-2 flex flex-wrap items-center justify-end sm:mr-0">
            {nav}
          </nav>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-border px-4 py-6">
        <nav aria-label="Footer" className="mx-auto flex max-w-5xl flex-wrap justify-center gap-x-4 text-sm text-muted-foreground sm:gap-x-6 sm:text-base">
          {[...FOOTER, ...(help ? [[`mailto:${help}`, "Help"] as const] : [])].map(([href, name]) => (
            <a key={href} href={href} className={cn("inline-flex min-h-11 items-center rounded-md no-underline hover:text-foreground", focusRing)}>
              {name}
            </a>
          ))}
        </nav>
      </footer>
    </div>
  );
}
