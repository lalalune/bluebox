import { useEffect, useRef } from "react";
import { KEYS, wayOfKey, type PageInfo } from "./pages.ts";
import { href } from "./place.ts";

export function Plain({ page, menu }: { readonly page: PageInfo; readonly menu: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [title, ...words] = (!menu && page.words) || ["Thank you for not calling."];
  useEffect(() => ref.current?.focus({ preventScroll: true }), [page.path, menu]);
  return (
    <main ref={ref} tabIndex={-1} className="bb-plain">
      <div>
        <div className="bb-dead" role="status">
          <p>The phone is dead. The words still work.</p>
          <button type="button" onClick={() => location.reload()}>
            Load again
          </button>
        </div>
        <h1>{title}</h1>
        {words.map((said) => (
          <p key={said}>{said}</p>
        ))}
        <nav aria-label="Menu">
          {KEYS.map(({ key, name }) => {
            const to = wayOfKey(key);
            return to ? (
              <a key={key} href={href(to)} aria-current={!menu && to === page.path ? "page" : undefined}>
                {name}
              </a>
            ) : null;
          })}
        </nav>
      </div>
    </main>
  );
}
