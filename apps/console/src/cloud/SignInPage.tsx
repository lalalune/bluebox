// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import { Panel } from "../components/shared.tsx";
import type { PageProps } from "../pages.ts";
import { leaveTo, nextPage } from "./leave.ts";
import { HostedOnly, Page, PageTitle } from "./parts.tsx";
import { SignInForm } from "./SignInForm.tsx";

export default function SignInPage({ address }: PageProps) {
  const next = nextPage(address.searchParams.get("next"));
  return (
    <Page at="/sign-in">
      <HostedOnly>
        {(offer) => (
          <Panel ariaLabel="Sign in" className="mx-auto w-full max-w-md">
            <PageTitle>Sign in</PageTitle>
            <SignInForm offer={offer} onIn={() => leaveTo(next)} />
          </Panel>
        )}
      </HostedOnly>
    </Page>
  );
}
