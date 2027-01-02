// spec/policy/index.md, "Story: Keep keys sealed and a true record of every call"; spec/pairing/index.md, "Story: Pair agents through single-use human confirmation without leaking raw tokens"; spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

const bodyText = extract((state) => state.document.body?.innerText ?? "");

const pathname = extract((state) => state.document.location.pathname.replace(/\/+$/, "") || "/");

const launcherCount = extract(
  (state) => state.document.querySelectorAll('a[aria-label*="with bluebox skill"]').length,
);

const homeHref = extract(
  (state) => state.document.querySelector('a[aria-label="bluebox Home"]')?.getAttribute("href") ?? "",
);

const buyingButtons = extract(
  (state) =>
    state.document.querySelectorAll('a[href^="/billing"]').length +
    Array.from(state.document.querySelectorAll("button")).filter((button) => /^(?:Pay|Add) \$/.test(button.textContent)).length,
);

export const nothingIsSoldAwayFromTheHostedService = always(() => buyingButtons.current === 0);

export const homeBrandAlwaysLinksToRoot = always(() => homeHref.current === "/");

export const allNineAgentLaunchersStayVisible = always(
  () => pathname.current !== "/developers" || launcherCount.current === 9,
);

export const zeroPersonalDataLeaks = always(
  () =>
    !bodyText.current.includes("Sandbox Mode") &&
    !bodyText.current.includes("sk_car_") &&
    !bodyText.current.includes("bbx_") &&
    !bodyText.current.includes("sk-ant-") &&
    !bodyText.current.includes("BEGIN PRIVATE KEY"),
);
