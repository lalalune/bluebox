# The Free Call

Everybody gets one real call before paying. It needs no card, it speaks with a ready voice, and it lasts at most three minutes. Bluebox pays for it. This page says who gets it, what uses it up, when it ends and what all of them together may cost. What comes after it stands in [Plans and prices](../core/plans.md).

## Story: Try one real call before I pay

> As somebody who does not know yet whether this works, I want one real call for free and without a card, so that I read the answer first and decide after that.

### One free call belongs to one email address and one Mac, and only a call that reached somebody uses it up

An account counts by its email address, however the address is written, also after it was deleted and opened again. A Mac counts by a number that the program on it made by chance and keeps. The number itself never leaves the Mac. The program sends only a keyed fingerprint of it, together with its key, and the service keeps only a second keyed fingerprint of that. Both fingerprints, of the address and of the Mac, are kept as long as the account is there, and 180 days after it was deleted. Either one is enough for a no: a new account on a Mac that had its free call has none, and neither has an old account on a new Mac. Without the fingerprint of a Mac there is no free call, so a key alone, in a program of somebody else, does not get one.

One free call runs at a time. Every call that went out is a try, and a wish that was written and not dialed is none. When a try reached nobody, the free call is still there: nobody picked up, only a machine did, the iPhone was not there, or something failed on our side. Three tries are the most. The program on the Mac says how the call ended, because only it knows. When it says nothing, for example because the Mac was switched off, the service decides by itself: a line on which it heard words counts as a call that reached somebody.

Somebody with bad will can still get around this, and nobody should think otherwise. Who changes the program can say three times that nobody was reached, and then has three short calls. Who takes a new email address and also deletes the folder of Bluebox on the Mac looks like a new person and gets a new free call, as often as they do both. No fingerprint of the machine itself is taken to stop that, because it would follow honest people, too. What stops it is the money: a free call can never cost more than what was set aside for it, and all free calls together never more than the limit of the day. So somebody who does this again and again can use up the free calls of a day for everybody else, and nothing more. Calls that are paid go on, and the next day there are free ones again.

```quint
type Stage = NoCall | GettingReady | OnTheLine | TheyTalk

type FreeCall = { stage: Stage, tries: int, isUsed: bool }

pure val mostTries = 3

pure val initial: FreeCall = { stage: NoCall, tries: 0, isUsed: false }

pure def canGetReady(c: FreeCall): bool =
  c.stage == NoCall and not(c.isUsed) and c.tries < mostTries

pure def getReady(c: FreeCall): FreeCall = { ...c, stage: GettingReady }

pure def canOpenTheLine(c: FreeCall): bool = c.stage == GettingReady

pure def openTheLine(c: FreeCall): FreeCall = { ...c, stage: OnTheLine, tries: c.tries + 1 }

pure def canHearWords(c: FreeCall): bool = c.stage == OnTheLine

pure def hearWords(c: FreeCall): FreeCall = { ...c, stage: TheyTalk }

pure def canEndIt(c: FreeCall, reachedSomebody: bool): bool = c.stage != NoCall

pure def endIt(c: FreeCall, reachedSomebody: bool): FreeCall =
  {
    stage: NoCall,
    tries: if (c.stage == GettingReady) c.tries + 1 else c.tries,
    isUsed: c.stage == TheyTalk and reachedSomebody
  }

pure def canLetItGo(c: FreeCall): bool = c.stage == GettingReady

pure def letItGo(c: FreeCall): FreeCall = { ...c, stage: NoCall }

pure def alwaysNobodyTriesMoreThanThreeTimes(c: FreeCall): bool =
  c.tries >= 0 and c.tries <= mostTries and (c.stage == GettingReady implies c.tries < mostTries)

pure def alwaysAUsedFreeCallRunsNoMore(c: FreeCall): bool =
  c.isUsed implies c.stage == NoCall

pure def stepAUsedFreeCallNeverComesBack(before: FreeCall, after: FreeCall): bool =
  after.tries >= before.tries and (before.isUsed implies after == before)

pure def stepOnlyACallThatReachedSomebodyUsesItUp(before: FreeCall, via: str, after: FreeCall): bool =
  (after.isUsed and not(before.isUsed)) implies (via == "endIt" and before.stage == TheyTalk)

pure def stepAWishThatWasNotDialedIsNoTry(before: FreeCall, via: str, after: FreeCall): bool =
  (via == "getReady" or via == "letItGo") implies after.tries == before.tries

pure def sometimesTheFreeCallIsUsed(c: FreeCall): bool = c.isUsed and c.tries == 1

pure def sometimesThreeTriesReachNobody(c: FreeCall): bool =
  not(c.isUsed) and c.stage == NoCall and c.tries == mostTries

pure val eval_witness_sometimesTheFreeCallIsUsed = (
  "getReady",
  "openTheLine",
  "hearWords",
  ("endIt", true)
)

pure val eval_witness_sometimesThreeTriesReachNobody = (
  "getReady",
  ("endIt", false),
  "getReady",
  "openTheLine",
  "hearWords",
  ("endIt", false),
  "getReady",
  "openTheLine",
  ("endIt", false)
)

type Past = { tries: int, isUsed: bool, isRunning: bool }

pure val pastValues = Set(
  { tries: 0, isUsed: false, isRunning: false },
  { tries: 2, isUsed: false, isRunning: false },
  { tries: 3, isUsed: false, isRunning: false },
  { tries: 1, isUsed: true, isRunning: false },
  { tries: 1, isUsed: false, isRunning: true }
)
pure val ofTheAccountValues = pastValues
pure val ofTheMacValues = pastValues

pure def isLeft(past: Past): bool = not(past.isUsed) and past.tries < mostTries

pure def freeCallIsThere(ofTheAccount: Past, ofTheMac: Past, hasEverPaid: bool): bool =
  isLeft(ofTheAccount) and isLeft(ofTheMac) and not(hasEverPaid)

pure def mayGetReady(ofTheAccount: Past, ofTheMac: Past, hasEverPaid: bool): bool =
  freeCallIsThere(ofTheAccount, ofTheMac, hasEverPaid) and not(ofTheAccount.isRunning) and not(ofTheMac.isRunning)

pure def lawANewAccountOnTheSameMacGetsNothing(ofTheAccount: Past, ofTheMac: Past, hasEverPaid: bool): bool =
  ofTheMac.isUsed implies not(freeCallIsThere(ofTheAccount, ofTheMac, hasEverPaid))

pure def lawTheSameAccountOnANewMacGetsNothing(ofTheAccount: Past, ofTheMac: Past, hasEverPaid: bool): bool =
  ofTheAccount.isUsed implies not(freeCallIsThere(ofTheAccount, ofTheMac, hasEverPaid))

pure def lawThreeTriesAreTheMost(ofTheAccount: Past, ofTheMac: Past, hasEverPaid: bool): bool =
  (ofTheAccount.tries >= mostTries or ofTheMac.tries >= mostTries) implies
    not(freeCallIsThere(ofTheAccount, ofTheMac, hasEverPaid))

pure def lawOneFreeCallRunsAtATime(ofTheAccount: Past, ofTheMac: Past, hasEverPaid: bool): bool =
  (ofTheAccount.isRunning or ofTheMac.isRunning) implies not(mayGetReady(ofTheAccount, ofTheMac, hasEverPaid))
```

### The three minutes begin with their first word, and the service counts them

Nobody loses a second to the ringing. The three minutes begin with the first word that the service hears on the line, and they run on when the call waits on hold. The service measures them with its own clock, and never asks the Mac for the time.

When they are over, the service says so on the open line of the ears. The program at home then lets both sides [finish their sentence](../call/quick.md), says a short goodbye and hangs up. The goodbye was fetched before the call, so it is there even when nothing else works. For 25 seconds more the service still hears, thinks and speaks for this call, so that no word breaks off in the middle. After that it does nothing more for it, whatever the program at home does.

A line on which nobody says a word for two minutes ends in the same way. A wish that was written and not dialed is kept ready for ten minutes. After the three minutes the brain has five more to write the answer down, and it only thinks then: this call hears and speaks no more.

```quint
import plans as Plans from "../core/plans"

type FreeTimes = { readyAt: int, lineAt: int, wordsAt: int }

type FreeMoment = BeforeTheCall | InTheCall | TimeForGoodbye | WritesTheAnswer | ItIsOver

type Work = Hears | Speaks | Thinks

pure val readySeconds = 600
pure val noWordsSeconds = 120
pure val goodbyeSeconds = 25
pure val answerSeconds = 300

pure val timesValues = Set(
  { readyAt: 1000, lineAt: 0, wordsAt: 0 },
  { readyAt: 1000, lineAt: 1100, wordsAt: 0 },
  { readyAt: 1000, lineAt: 1100, wordsAt: 1130 }
)
pure val nowValues = Set(1000, 1100, 1219, 1220, 1245, 1309, 1310, 1334, 1335, 1545, 1599, 1600, 1635)

pure def talkEndsAt(times: FreeTimes): int =
  if (times.wordsAt > 0) times.wordsAt + Plans::freeCallSeconds
  else times.lineAt + noWordsSeconds

pure def momentAt(times: FreeTimes, now: int): FreeMoment =
  if (times.lineAt <= 0) (if (now < times.readyAt + readySeconds) BeforeTheCall else ItIsOver)
  else if (now < talkEndsAt(times)) InTheCall
  else if (now < talkEndsAt(times) + goodbyeSeconds) TimeForGoodbye
  else if (now < talkEndsAt(times) + goodbyeSeconds + answerSeconds) WritesTheAnswer
  else ItIsOver

pure def worksNow(moment: FreeMoment, work: Work): bool =
  if (moment == ItIsOver) false
  else if (moment == WritesTheAnswer) work == Thinks
  else true

pure def lawNoFreeCallGoesOnAfterItsThreeMinutes(times: FreeTimes, now: int, work: Work): bool =
  (times.lineAt > 0 and times.wordsAt > 0 and now >= times.wordsAt + Plans::freeCallSeconds + goodbyeSeconds and work != Thinks) implies
    not(worksNow(momentAt(times, now), work))

pure def lawALineWithoutAWordEndsToo(times: FreeTimes, now: int, work: Work): bool =
  (times.lineAt > 0 and times.wordsAt <= 0 and now >= times.lineAt + noWordsSeconds + goodbyeSeconds and work != Thinks) implies
    not(worksNow(momentAt(times, now), work))

pure def lawTheWholeThreeMinutesAreGiven(times: FreeTimes, now: int, work: Work): bool =
  (times.lineAt > 0 and times.wordsAt > 0 and now < times.wordsAt + Plans::freeCallSeconds) implies
    (momentAt(times, now) == InTheCall and worksNow(momentAt(times, now), work))

pure def lawTheAnswerIsStillWritten(times: FreeTimes, now: int): bool =
  (times.lineAt > 0 and now < talkEndsAt(times) + goodbyeSeconds + answerSeconds) implies
    worksNow(momentAt(times, now), Thinks)

pure def lawNothingWorksForEver(times: FreeTimes, now: int, work: Work): bool =
  (now >= times.readyAt + readySeconds and (times.lineAt <= 0 or now >= talkEndsAt(times) + goodbyeSeconds + answerSeconds)) implies
    not(worksNow(momentAt(times, now), work))
```

### A free call can cost us 25 cents at most, and all free calls of a day what the owner allows

Nobody pays for a free call, so it never touches a [wallet](./money.md), and it adds nothing to the [limit of the day](./desk.md) for customers. It is counted in what it costs us, with the highest prices that Bluebox accepts for a letter, a second and a token. In a usual call that is about 9 cents.

When a free call gets ready, 25 cents are set aside for it from the free money of the day. Reading the wish, looking up the number, the lines that are fetched before the call, the call itself and the answer after it all come out of these 25 cents. When they are used up, the call ends as if its time was over. What was not used goes back as soon as the answer is written. A wish that was not dialed gives the rest back too, but what it cost stays on the same 25 cents. So who writes wishes and never calls uses up one try with them and nothing more.

The free money of a day starts at $10. The owner can change it, and can switch free calls off without touching anything else. When it does not reach for one more call, the answer is: "Free calls are used up for today. Try tomorrow, or start for $9." When it does not reach only because other free calls are running this minute, the answer says that instead, because then it is a matter of minutes. A free call that is ready or running is never stopped by the limit of the day. "Stop everything" stops free calls, too.

```quint
type FreeMoney = OneMoreFits | TooManyAtOnce | UsedUpForToday

pure val mostFreeMicros = 250000

pure val usedValues = Set(0, 9750000, 9750001, 10000000)
pure val setAsideValues = Set(0, 250000, 5000000)
pure val dayLimitValues = Set(0, 249999, 250000, 10000000)
pure val spentValues = Set(0, 90000, 250000)
pure val heldValues = Set(0, 8100, 160000)
pure val amountValues = Set(0, 1, 8100, 250000)

pure def freeMoneyLeft(used: int, setAside: int, dayLimit: int): FreeMoney =
  if (used + mostFreeMicros > dayLimit) UsedUpForToday
  else if (used + setAside + mostFreeMicros > dayLimit) TooManyAtOnce
  else OneMoreFits

pure def fitsInTheCall(spent: int, held: int, amount: int): bool =
  amount > 0 and spent + held + amount <= mostFreeMicros

pure def lawTheDayNeverPassesItsFreeLimit(used: int, setAside: int, dayLimit: int): bool =
  freeMoneyLeft(used, setAside, dayLimit) == OneMoreFits implies used + setAside + mostFreeMicros <= dayLimit

pure def lawALimitOfNothingGivesNoFreeCall(used: int, setAside: int): bool =
  used >= 0 implies freeMoneyLeft(used, setAside, 0) == UsedUpForToday

pure def lawACallNeverCostsMoreThanWasSetAside(spent: int, held: int, amount: int): bool =
  fitsInTheCall(spent, held, amount) implies spent + held + amount <= mostFreeMicros
```

### A free call speaks with a ready voice, to one place, and shows its price only after the answer

A copied voice needs a plan. When somebody without a plan has copied one already, the free call still speaks with a [ready voice](./voices.md). When a wish names several places, the free call goes to the first one that answers. The others are not called, and the page says so.

What the person reads before the call and after the answer stands on [the page for calls](../console/calls.md).
