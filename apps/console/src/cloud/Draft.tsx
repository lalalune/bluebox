import { Alert } from "@repo/ui";
import type { ReactNode } from "react";
import { Page, PageTitle } from "./parts.tsx";

export function Draft({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Page>
        <article data-look="article" className="flex flex-col gap-4">
          <PageTitle>{title}</PageTitle>
          <Alert variant="warn">This is a draft. A lawyer has not read it yet, and it is not in force.</Alert>
          {children}
        </article>
    </Page>
  );
}
