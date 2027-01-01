// spec/console/calls.md, "Story: Get Bluebox ready to call"
import { Page } from "../cloud/parts.tsx";
import { surroundings } from "../place.ts";
import { useResource } from "../resource.ts";
import { useHome } from "./home.ts";
import { HomePlace } from "./HomeFrame.tsx";
import { Loading, NotRunning, OnYourOwnMac, TooOld } from "./OtherTimes.tsx";
import { SetUp } from "./SetUp.tsx";
import { factsOf } from "./steps.ts";

const STORY = 'spec/console/calls.md, "Story: Get Bluebox ready to call"';

function SetUpNow() {
  const now = useHome();
  const facts = factsOf(now);
  return (
    <HomePlace at="/set-up" now={now} story={STORY} name="Get ready">
      {now.tooOld ? <TooOld /> : facts === undefined ? <Loading /> : <SetUp facts={facts} />}
    </HomePlace>
  );
}

export default function SetUpPage() {
  const here = useResource(surroundings);
  if (here.live) return <SetUpNow />;
  return (
    <Page at="/set-up">
      <section aria-label="Get ready" data-story={STORY} className="flex flex-col gap-6">
        {!here.settled ? <Loading /> : here.place === "OwnComputer" ? <NotRunning /> : <OnYourOwnMac />}
      </section>
    </Page>
  );
}
