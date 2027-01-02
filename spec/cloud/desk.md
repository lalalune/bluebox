# Owner's Switches

One desk for the whole service, used only by its owner. A new installation starts with sign-ups closed and nothing for sale.

## Story: Stop everything with one switch

> As the owner of a hosted Bluebox, I want one switch that stops all paid work at once and a daily limit across all customers, so that a mistake or an attack can never cost more than I chose.

### Everything starts closed, and stopping refuses all new work without touching the other switches

`stop` refuses the very next job of every customer and hangs up the computers that are connected through links. `resume` lets the services that were open before continue, and opens nothing that was closed. Sign-ups, links, speaking, listening, [free calls](./free.md) and [calls that the service places itself](#hosted-calls-have-a-switch-of-their-own-and-need-speaking-and-listening) each open separately. While sign-ups are closed the owner can still [let single people in](./access.md). Copying a voice and thinking have no switch of their own: both are open exactly while speaking is. While everything is stopped nobody new can open an account, and only people who already have one get a sign-in code. The owner can put one account on hold and [delete its voices](./voices.md) and can add a number that [Bluebox never calls again](./never.md). The owner page also lists what needs a person. The owner clears a note when it is taken care of. A note about something that is still open, like a dispute, stays until that is over.

Every five minutes the service cleans up by itself: money that was set aside, old sign-ins, links, voices, hosted calls that never reported back and trial copies of voices. Each of these jobs runs on its own. When one fails, the others still finish, and it is tried again after five minutes. When it failed three times within fifteen minutes, [the owner gets a note](./watch.md) that goes away when the job works again. So a damaged wallet can never keep a removed voice alive.

Inside each job every person is on their own too. When the money, the payment, the link or the old account of one person cannot be settled, all others still are. The one who is left is tried again every five minutes, and the note to the owner stays until nobody is left. The service compares its payments with Stripe once a day. Everybody whose numbers differ goes on a list, and a name leaves the list only when it was really settled. So the day never counts as compared for somebody who was skipped. When Stripe does not answer, the list cannot be made, and the whole comparison is tried again after five minutes.

```quint
type Service = Links | Speaking | Listening | FreeCalls | Calls

type Desk = {
  stopped: bool,
  signupsOpen: bool,
  open: Set[Service],
  day: int,
  dayTotal: int,
  dayLimit: int,
  freeLimit: int
}

pure val initial: Desk = {
  stopped: false,
  signupsOpen: false,
  open: Set(),
  day: 0,
  dayTotal: 0,
  dayLimit: 200000000,
  freeLimit: 10000000
}

pure val amountValues = Set(-1, 0, 3000, 25000000, 200000000)
pure val dayValues = Set(0, 1, 2)
pure val limitValues = Set(-1, 0, 100000000, 200000000)

pure def totalOn(d: Desk, day: int): int =
  if (day == d.day) d.dayTotal else 0

pure def canStop(d: Desk): bool = not(d.stopped)
pure def stop(d: Desk): Desk = { ...d, stopped: true }
pure def canResume(d: Desk): bool = d.stopped
pure def resume(d: Desk): Desk = { ...d, stopped: false }

pure def canSetSignups(d: Desk, signupsOpen: bool): bool = signupsOpen != d.signupsOpen
pure def setSignups(d: Desk, signupsOpen: bool): Desk = { ...d, signupsOpen: signupsOpen }

pure def newPeopleMayEnter(d: Desk): bool = not(d.stopped) and d.signupsOpen

pure def lawAStoppedDeskLetsNobodyNewIn(d: Desk): bool = d.stopped implies not(newPeopleMayEnter(d))

pure def canOpenService(d: Desk, service: Service): bool = not(d.open.contains(service))
pure def openService(d: Desk, service: Service): Desk = { ...d, open: d.open.union(Set(service)) }
pure def canCloseService(d: Desk, service: Service): bool = d.open.contains(service)
pure def closeService(d: Desk, service: Service): Desk = { ...d, open: d.open.exclude(Set(service)) }

pure def stepStoppingChangesNothingElse(before: Desk, via: str, after: Desk): bool =
  (via == "stop" or via == "resume") implies (
    after.signupsOpen == before.signupsOpen and
    after.open.subseteq(before.open) and
    before.open.subseteq(after.open) and
    after.dayTotal == before.dayTotal
  )

pure def stepOnlyTheOwnerOpensAService(before: Desk, via: str, after: Desk): bool =
  via == "openService" or after.open.forall(s => before.open.contains(s))
```

### Work starts only in an open service and inside the day's limit for all customers together

The limit starts at $200 a day for the whole service. The owner can change it. When a job ends, only what it cost stays in the day: the price that was charged or, for work that failed or was [dropped](./money.md#work-that-is-dropped-costs-little-and-a-pause-is-short), what we had to pay for it ourselves. The rest of what was set aside goes back to the day. So nobody can close the service for everybody with work that never ran. A link has no price for use, so it never counts in the day. It works while links are open and nothing is stopped. The owner of the service has one link without a plan, so somebody who runs it only for himself needs no shop.

```quint
pure def linksMayWork(d: Desk): bool = not(d.stopped) and d.open.contains(Links)

pure val planLinksValues = Set(0, 1)

pure def linksFor(isOwner: bool, planLinks: int): int =
  if (isOwner and planLinks < 1) 1 else planLinks

pure def lawOnlyTheOwnerNeedsNoPlanForALink(planLinks: int): bool =
  linksFor(false, planLinks) == planLinks and linksFor(true, planLinks) >= 1

pure def lawAStoppedDeskWorksNoLinks(d: Desk): bool = d.stopped implies not(linksMayWork(d))

pure def canStart(d: Desk, service: Service, amount: int, day: int): bool =
  not(d.stopped) and
  service != Links and
  service != FreeCalls and
  d.open.contains(service) and
  amount > 0 and
  day >= d.day and
  totalOn(d, day) + amount <= d.dayLimit

pure def start(d: Desk, service: Service, amount: int, day: int): Desk =
  { ...d, day: day, dayTotal: totalOn(d, day) + amount }

pure def canGiveBack(d: Desk, amount: int, day: int): bool =
  amount > 0 and day == d.day and amount <= d.dayTotal

pure def giveBack(d: Desk, amount: int, day: int): Desk =
  { ...d, dayTotal: d.dayTotal - amount }

pure def canSetDayLimit(d: Desk, limit: int): bool = limit >= 0 and limit != d.dayLimit
pure def setDayLimit(d: Desk, limit: int): Desk = { ...d, dayLimit: limit }

pure def alwaysTheDayIsCountedFromZero(d: Desk): bool =
  d.day >= 0 and d.dayTotal >= 0 and d.dayLimit >= 0 and d.freeLimit >= 0

pure def stepNothingStartsWhileStoppedOrOverTheLimit(before: Desk, via: str, after: Desk): bool =
  via == "start" implies (
    not(before.stopped) and
    before.open.size() > 0 and
    after.dayTotal <= after.dayLimit
  )

pure def sometimesTheDayIsFull(d: Desk): bool =
  d.dayLimit > 0 and d.dayTotal == d.dayLimit

pure def sometimesAnOpenServiceIsStopped(d: Desk): bool =
  d.stopped and d.open.contains(Links)

pure val eval_witness_sometimesTheDayIsFull = (
  ("openService", Speaking),
  ("start", Speaking, 200000000, 1)
)

pure val eval_witness_sometimesAnOpenServiceIsStopped = (
  ("openService", Links),
  "stop"
)
```

### Free calls have a switch and a limit of their own, and need speaking and listening

A [free call](./free.md) hears, thinks and speaks like a paid one, so it needs speaking and listening to be open as well. Its money never counts in the limit for all customers together. The limit for free calls starts at $10 a day, and the owner can change it. A limit of zero gives no free call. On the owner page both stand side by side, with what the free calls of the day have cost so far and how many they were. The most that one day can cost us is therefore the one limit plus the other.

```quint
pure def freeCallsMayStart(d: Desk): bool =
  not(d.stopped) and d.open.contains(FreeCalls) and d.open.contains(Speaking) and d.open.contains(Listening)

pure def canSetFreeLimit(d: Desk, limit: int): bool = limit >= 0 and limit != d.freeLimit
pure def setFreeLimit(d: Desk, limit: int): Desk = { ...d, freeLimit: limit }

pure def lawAStoppedDeskGivesNoFreeCall(d: Desk): bool = d.stopped implies not(freeCallsMayStart(d))

pure def stepTheTwoLimitsDoNotTouchEachOther(before: Desk, via: str, after: Desk): bool =
  (via != "setFreeLimit" implies after.freeLimit == before.freeLimit) and
  (via == "setFreeLimit" implies (after.dayLimit == before.dayLimit and after.dayTotal == before.dayTotal))
```

### Hosted calls have a switch of their own, and need speaking and listening

A [call that the service places itself](../core/plans.md#story-call-as-myself-with-three-minutes-free) hears, thinks and speaks, so it needs speaking and listening to be open as well, like a free call. Its paid seconds are work like any other: they start only while the switch for hosted calls is open, and they count in the limit of the day for all customers together. The trial of a copied voice for visitors is open exactly while hosted calls are.

```quint
pure def hostedCallsMayStart(d: Desk): bool =
  not(d.stopped) and d.open.contains(Calls) and d.open.contains(Speaking) and d.open.contains(Listening)

pure def lawAStoppedDeskPlacesNoCall(d: Desk): bool = d.stopped implies not(hostedCallsMayStart(d))
```
