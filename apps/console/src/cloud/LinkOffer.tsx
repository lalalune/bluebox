// spec/core/plans.md, "Story: See what hosting costs"; spec/core/link.md, "Story: Reach my own Bluebox from an online agent"
import { Links } from "@bluebox/core";
import { sells } from "../../gen/console.ts";
import { Panel } from "../components/shared.tsx";
import { surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import { LinkButton } from "./parts.tsx";
import { wallet } from "./state.ts";
import { counted, priceOf } from "./words.ts";

function ForPeopleWithoutAPlan() {
  const money = useResource(wallet);
  if (money === null || (money.ok && money.gives.plan.open)) return null;
  return (
    <Panel title="Let online agents reach your Mac" ariaLabel="Link">
      <p>
        Link, {priceOf("Link")}. One web address that lets online agents use the Bluebox on your own computer.{" "}
        {counted(Links.requestsPerMonth, "request")} and {counted(Links.minutesPerMonth, "minute")} in use a month. Then it pauses. It never bills extra. The Studio
        plan has one link in it already.
      </p>
      <div>
        <LinkButton href="/billing?item=Link">Get Link</LinkButton>
      </div>
    </Panel>
  );
}

export function LinkOffer() {
  const { place, offer } = useResource(surroundings);
  return sells(place, offer?.items.some(({ item, offered }) => item === "Link" && offered) ?? false) ? <ForPeopleWithoutAPlan /> : null;
}
