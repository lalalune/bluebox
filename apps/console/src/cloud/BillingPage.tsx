// spec/cloud/money.md, "Story: Pay first, then use"; spec/cloud/money.md, "Story: Buy a plan or a top-up and get exactly that / A top-up is sold only to somebody who can use it"; spec/core/plans.md, "Story: See what hosting costs"
import { Plans, type OfferView, type WalletView } from "@bluebox/core";
import { Alert } from "@repo/ui";
import { useState } from "react";
import { aboutCallMinutes } from "../calls/minutes.ts";
import { Panel } from "../components/shared.tsx";
import type { PageProps } from "../pages.ts";
import { createResource, useResource } from "../resource.ts";
import { callCloud, type Reply } from "./client.ts";
import { leaveTo } from "./leave.ts";
import { AmountForm, LinkButton, Loaded, Page, PageTitle, PressButton, Problem, SignedIn } from "./parts.tsx";
import { showWallet, useWork, wallet } from "./state.ts";
import { WalletNotices } from "./WalletNotices.tsx";
import { CENT, DAY_LIMITS, ITEM_NAMES, aboutMinutes, dayWords, dollars, newDayWords, priceOf, whatYouGet } from "./words.ts";

function PlanWindow({ money, offer }: { readonly money: WalletView; readonly offer: OfferView }) {
  const work = useWork();
  const { item, paidUntil, ending, open } = money.plan;
  const hasPaid = item !== null || money.lines.some(({ kind }) => kind === "payment");
  return (
    <Panel title="Your plan">
      {item === null ? (
        <p>You have no plan.</p>
      ) : (
        <>
          <p className="text-lg font-semibold">
            {ITEM_NAMES[item]}, {priceOf(item)}
          </p>
          <p>
            {!open
              ? paidUntil === 0
                ? "This plan is closed. Its payment was given back or is disputed."
                : `This plan is closed. It was paid until ${dayWords(paidUntil)}.`
              : ending
                ? `Cancelled. It works until ${dayWords(paidUntil)} and does not renew.`
                : `Paid until ${dayWords(paidUntil)}. Then it renews.`}
          </p>
        </>
      )}
      <p>
        Left to spend: {dollars(money.left)}
        {money.left > 0 ? `, ${aboutMinutes(money.left)} of speech` : ""}
      </p>
      <WalletNotices money={money} offer={offer} />
      <p>Stripe keeps your card and invoices. We never see your card number.</p>
      <div className="flex flex-wrap gap-2">
        {hasPaid ? (
          <PressButton
            busy={work.busy}
            onPress={() => work.attempt(async () => openAt(await callCloud("POST /api/cloud/portal", {})))}
          >
            Card, invoices and cancelling
          </PressButton>
        ) : null}
        {money.stopped ? null : (
          <PressButton off={work.busy} onPress={() => work.run("POST /api/cloud/wallet/stopped", { asks: { stopped: true } }, showWallet)}>
            Pause my voice
          </PressButton>
        )}
      </div>
      <Problem message={work.problem} />
    </Panel>
  );
}

function openAt(reply: Reply<{ readonly url: string }>): string {
  return reply.ok ? leaveTo(reply.gives.url) : reply.refusal.message;
}

function BuyRow({ item, only }: { readonly item: Plans.Item; readonly only: boolean }) {
  const work = useWork();
  return (
    <li className="flex flex-col items-start gap-2 border-t border-border pt-5 first:border-t-0 first:pt-0">
      <div className="flex w-full flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="text-lg font-semibold">
          {ITEM_NAMES[item]}
        </h3>
        <span>{priceOf(item)}</span>
      </div>
      <ul className="list-disc pl-5 text-muted-foreground">
        {whatYouGet(item).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
        <PressButton
          strong={only}
          busy={work.busy}
          onPress={() => work.attempt(async () => openAt(await callCloud("POST /api/cloud/checkout", { asks: { item } })))}
        >
          Pay {dollars(Plans.priceCents(item) * CENT)}
        </PressButton>
      <Problem message={work.problem} />
    </li>
  );
}

function BuyWindow({ offer, money, wanted }: { readonly offer: OfferView; readonly money: WalletView; readonly wanted: string | null }) {
  const current = money.plan.open ? money.plan.item : null;
  const mayTopUp = current !== null && Plans.voicesIncluded(current) > 0;
  const forSale = offer.items
    .filter(({ item, offered }) => offered && (Plans.isMonthly(item) ? current === null : mayTopUp))
    .filter(({ item }) => item !== "Link" || wanted === "Link");
  const chosen = forSale.filter(({ item }) => item === wanted);
  const shown = chosen.length > 0 ? chosen : forSale;
  if (money.frozen || money.disputed) {
    return (
      <Panel title="Buy">
        <p>You can buy again when this account is no longer on hold.</p>
      </Panel>
    );
  }
  return (
    <Panel title="Buy">
      {current !== null ? (
        <p>To change plans, cancel the one you have and wait until its paid month ends.</p>
      ) : shown.length === 0 ? (
        <p>Nothing is for sale right now.</p>
      ) : null}
      <ul className="flex flex-col gap-5">
        {shown.map(({ item }) => (
          <BuyRow key={item} item={item} only={shown.length === 1} />
        ))}
      </ul>
      {!mayTopUp && offer.items.some(({ item, offered }) => offered && !Plans.isMonthly(item)) ? (
        <p>You can add minutes once you have a plan with a voice.</p>
      ) : null}
      {shown.length > 0 ? <p>You pay on Stripe&apos;s page and come back here. Tax may be added there.</p> : null}
      {shown.length < forSale.length ? <a href="/billing">See everything for sale</a> : null}
    </Panel>
  );
}

function LimitWindow({ money }: { readonly money: WalletView }) {
  return (
    <Panel title="Daily limit">
      <p>
        Your limit is {dollars(money.dayLimit)} a day. Today it is {dollars(money.dayLimitToday)}, and{" "}
        {dollars(money.usedToday)} is used. A new day starts at {newDayWords()} your time.
      </p>
      <p>{DAY_LIMITS}</p>
      <AmountForm
        label="New limit in dollars"
        set={(micros) => callCloud("POST /api/cloud/wallet/day-limit", { asks: { micros } })}
        show={showWallet}
      />
    </Panel>
  );
}

function arrivalOf(session: string) {
  return createResource<Reply<WalletView> | null>(null, async (signal) => {
    const reply = await callCloud("POST /api/cloud/checkout/arrived", { asks: { session }, signal });
    if (reply.ok) showWallet(reply.gives);
    return reply;
  });
}

function Welcome({ money }: { readonly money: WalletView }) {
  const { item, open } = money.plan;
  return open && item !== null && Plans.voicesIncluded(item) > 0 && money.left > 0 ? (
    <Panel ariaLabel="Paid" className="border-ok">
      <p role="status" className="text-2xl font-semibold tracking-tight">
        You&apos;re in.
      </p>
      <p>
        Thank you. You have {aboutCallMinutes(money.left)}, or {aboutMinutes(money.left)} of typed speech. Some payments take a few days to arrive.
      </p>
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/dashboard" strong size="lg">
          Make a call
        </LinkButton>
        <LinkButton href="/create" size="lg">
          Type something
        </LinkButton>
      </div>
    </Panel>
  ) : (
    <Alert variant="ok">Thank you. What you have now is below. Some payments take a few days to arrive.</Alert>
  );
}

function Arrived({ session }: { readonly session: string }) {
  const [arrival] = useState(() => arrivalOf(session));
  const reply = useResource(arrival);
  if (reply === null) {
    return <Alert variant="info">Checking your payment with Stripe…</Alert>;
  }
  if (reply.ok) {
    return <Welcome money={reply.gives} />;
  }
  return (
    <>
      <Alert variant="warn">
        We could not check this payment yet. {reply.refusal.message} If you paid, it still counts, and you do not need to pay
        again.
      </Alert>
      <div>
        <PressButton onPress={arrival.reload}>Check again</PressButton>
      </div>
    </>
  );
}

export default function BillingPage({ address }: PageProps) {
  const session = address.searchParams.get("session");
  return (
    <Page>
      <SignedIn next={`/billing${address.search}`}>
        {(_, offer) => (
          <section aria-label="Billing" data-story='spec/cloud/money.md, "Story: Pay first, then use"' className="flex flex-col gap-6">
            <PageTitle>Billing</PageTitle>
            {session === null ? null : <Arrived session={session} />}
            <Loaded from={wallet} next="/billing">
              {(money) => (
                <>
                  <PlanWindow money={money} offer={offer} />
                  <BuyWindow offer={offer} money={money} wanted={address.searchParams.get("item")} />
                  <LimitWindow money={money} />
                </>
              )}
            </Loaded>
            <div>
              <LinkButton href="/account">Back to your account</LinkButton>
            </div>
          </section>
        )}
      </SignedIn>
    </Page>
  );
}
