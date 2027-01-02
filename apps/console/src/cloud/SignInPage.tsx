// spec/cloud/access.md, "Story: Open an account and keep my keys to myself"
import type { PageProps } from "../pages.ts";
import { takesNewPeople } from "../place.ts";
import { leaveTo, nextPage } from "./leave.ts";
import { HostedOnly } from "./parts.tsx";
import { SignInForm } from "./SignInForm.tsx";
import { Stage, Loud } from "./Stage.tsx";

export default function SignInPage({ address }: PageProps) {
  const next = nextPage(address.searchParams.get("next"));
  return (
    <Stage>
      <HostedOnly>
        {(offer) => (
          <section aria-label={takesNewPeople({ offer }) ? "Sign up or sign in" : "Sign in"} className="relative z-[3] flex w-full flex-col items-center gap-6">
            <Loud>{takesNewPeople({ offer }) ? "Sign up or sign in" : "Sign in"}</Loud>
            <div data-part="card" className="w-full max-w-md rounded-xl bg-background p-6 text-left shadow-lg">
              <SignInForm offer={offer} onIn={() => leaveTo(next)} />
            </div>
          </section>
        )}
      </HostedOnly>
    </Stage>
  );
}
