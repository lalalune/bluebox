import { useCallback, useEffect, useRef } from "react";
import { InLine } from "./InLine.tsx";
import { useMyPlace } from "./line.ts";
import { KEYS, pageOfKey, type PageInfo } from "./pages.ts";
import { href } from "./place.ts";

export function Plain({ page, menu }: { readonly page: PageInfo; readonly menu: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const isIn = useMyPlace() !== "";
  const [title, ...words] = (!menu && page.words) || ["Thank you for not calling."];
  const isLine = !menu && page.path === "/get";
  const arrive = useCallback(() => ref.current?.focus({ preventScroll: true }), []);
  useEffect(arrive, [arrive, page.path, menu]);
  return (
    <main ref={ref} tabIndex={-1} className="bb-plain">
      <div>
        <div className="bb-dead" role="status">
          <p>The phone is dead. The words still work.</p>
          <button type="button" onClick={() => location.reload()}>
            Load again
          </button>
        </div>
        <h1>{isLine && isIn ? "You are in line." : title}</h1>
        {isLine ? <InLine ref={null} done={arrive} /> : null}
        {isLine && isIn ? null : words.map((said) => <p key={said}>{said}</p>)}
        <nav aria-label="Menu">
          {KEYS.map(({ key, name }) => {
            const to = pageOfKey(key);
            return to ? (
              <a key={key} href={href(to.path)} aria-current={!menu && to.path === page.path ? "page" : undefined}>
                {name}
              </a>
            ) : null;
          })}
        </nav>
      </div>
    </main>
  );
}
