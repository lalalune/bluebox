import { lazy, type ComponentType } from "react";

export interface PageProps {
  readonly address: URL;
}

interface PageEntry {
  readonly title: string;
  readonly Page: ComponentType<PageProps>;
}

const PLANS: PageEntry = { title: "Plans and prices", Page: lazy(() => import("./cloud/PlansPage.tsx")) };

const PAGES: Readonly<Record<string, PageEntry>> = {
  voice: { title: "My voice", Page: lazy(() => import("./cloud/VoicePage.tsx")) },
  create: { title: "Type and hear it", Page: lazy(() => import("./cloud/CreatePage.tsx")) },
  call: { title: "Call", Page: lazy(() => import("./calls/CallPage.tsx")) },
  "set-up": { title: "Set-up", Page: lazy(() => import("./calls/SetUpPage.tsx")) },
  dashboard: { title: "Calls", Page: lazy(() => import("./cloud/DashboardPage.tsx")) },
  "try-your-voice": { title: "Try your own voice", Page: lazy(() => import("./cloud/VoiceTrial.tsx")) },
  calls: { title: "Calls from your own iPhone", Page: lazy(() => import("./calls/CallsPage.tsx")) },
  plans: PLANS,
  prices: PLANS,
  developers: { title: "For developers", Page: lazy(() => import("./cloud/DevelopersPage.tsx")) },
  keys: { title: "Keys and links", Page: lazy(() => import("./cloud/KeysPage.tsx")) },
  run: { title: "Run it yourself", Page: lazy(() => import("./cloud/RunPage.tsx")) },
  "sign-in": { title: "Sign up or sign in", Page: lazy(() => import("./cloud/SignInPage.tsx")) },
  line: { title: "Get in line", Page: lazy(() => import("./cloud/LinePage.tsx")) },
  account: { title: "Account", Page: lazy(() => import("./cloud/AccountPage.tsx")) },
  billing: { title: "Billing", Page: lazy(() => import("./cloud/BillingPage.tsx")) },
  approve: { title: "Allow an agent", Page: lazy(() => import("./cloud/ApprovePage.tsx")) },
  mac: { title: "Is this your Mac?", Page: lazy(() => import("./cloud/MacPage.tsx")) },
  desk: { title: "Owner", Page: lazy(() => import("./cloud/DeskPage.tsx")) },
  terms: { title: "Terms (draft)", Page: lazy(() => import("./cloud/TermsPage.tsx")) },
  privacy: { title: "Privacy (draft)", Page: lazy(() => import("./cloud/PrivacyPage.tsx")) },
};

export function pageAt(pathname: string): PageEntry | undefined {
  const [, first = ""] = pathname.split("/");
  return Object.hasOwn(PAGES, first) ? PAGES[first] : undefined;
}
