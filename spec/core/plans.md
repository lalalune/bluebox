# Hosted Plans and Prices

What hosted Bluebox sells, what each thing costs, and what a payment opens. Everybody gets [one free call](#the-first-call-is-free-and-after-it-a-plan-pays) before paying, and there is no free plan. The Mac program, the website and the hosted service all read these numbers from here, so a price is written once. The code is open, and running it yourself needs none of this.

Money is counted in whole millionths of a US dollar. One cent is 10,000 of them.

## Story: See what hosting costs

> As a visitor, I want to see what a voice of my own costs each month and about how much speech that buys, so that I know the price before I open an account.

### Every plan and top-up has one price, and money bought for use is worth what was paid

`Starter` is $9 a month with one copied voice, `Creator` is $19 with three and `Studio` is $39 with ten. Each gives the same amount to spend as its price, and `Studio` also has one link. `Link` is $5 for one web address for a Bluebox on your own computer, with no money for use and no voice. A top-up is only money to spend. Money to spend never expires.

```quint
type Item = Link | Starter | Creator | Studio | TopUp10 | TopUp25 | TopUp100

pure val microsPerCent = 10000

pure def priceCents(thing: Item): int =
  if (thing == Link) 500
  else if (thing == Starter) 900
  else if (thing == Creator) 1900
  else if (thing == Studio) 3900
  else if (thing == TopUp10) 1000
  else if (thing == TopUp25) 2500
  else 10000

pure def isMonthly(thing: Item): bool =
  thing == Link or thing == Starter or thing == Creator or thing == Studio

pure def creditMicros(thing: Item): int =
  if (thing == Link) 0 else priceCents(thing) * microsPerCent

pure def linksIncluded(thing: Item): int =
  if (thing == Link or thing == Studio) 1 else 0

pure def voicesIncluded(thing: Item): int =
  if (thing == Starter) 1
  else if (thing == Creator) 3
  else if (thing == Studio) 10
  else 0

pure def lawMoneyForUseEqualsThePrice(thing: Item): bool =
  creditMicros(thing) == 0 or creditMicros(thing) == priceCents(thing) * microsPerCent

pure def lawEveryItemGivesALinkOrMoney(thing: Item): bool =
  linksIncluded(thing) > 0 or creditMicros(thing) > 0

pure def lawOnlyAPlanWithMoneyIncludesVoices(thing: Item): bool =
  voicesIncluded(thing) > 0 iff (isMonthly(thing) and creditMicros(thing) > 0)
```

### The first call is free, and after it a plan pays

Everybody gets [one call](../cloud/free.md) before paying. It lasts at most three minutes, it speaks with a ready voice, and it needs no card. After it, and for everything else, a plan pays. Every page, the Mac app, the terms and every film say it in the same words: "Your first call is free. Then from $9 a month." As long as nothing is for sale, "(planned)" stands behind it.

An open plan with a voice always comes first. So nobody who pays gets a call that ends after three minutes, and a plan whose money is used up does not turn into a free call.

```quint
type CallPayer = ThePlanPays | TheFreeCallPays | NobodyPays
type FreeCallAnswer = ItIsThere | ItIsUsedUp | UsedUpForToday | TooManyAtOnce | NoFreeCalls

pure val freeCallSeconds = 180

pure val includedValues = Set(0, 1, 10)
pure val moneyLeftValues = Set(-1, 0, 1, 9000000)

pure def whoPaysTheCall(planIsOpen: bool, included: int, moneyLeft: int, freeCallIsThere: bool): CallPayer =
  if (planIsOpen and included > 0) (if (moneyLeft > 0) ThePlanPays else NobodyPays)
  else if (freeCallIsThere) TheFreeCallPays
  else NobodyPays

pure def lawTheFirstCallNeedsNoCard(included: int, moneyLeft: int): bool =
  whoPaysTheCall(false, included, moneyLeft, true) == TheFreeCallPays

pure def lawWhoHasAPlanIsNotCutOffAfterThreeMinutes(included: int, moneyLeft: int, freeCallIsThere: bool): bool =
  included > 0 implies whoPaysTheCall(true, included, moneyLeft, freeCallIsThere) != TheFreeCallPays

pure def lawAfterTheFreeCallAPlanPays(planIsOpen: bool, included: int, moneyLeft: int): bool =
  whoPaysTheCall(planIsOpen, included, moneyLeft, false) == ThePlanPays iff (planIsOpen and included > 0 and moneyLeft > 0)
```

### Each use is priced in whole units, above what it costs to buy

Speaking costs 100 millionths of a dollar a letter, which is $0.10 for 1,000 letters. Listening costs 180 millionths a second, live and for files, started seconds counted whole, which is $0.0108 a minute. Thinking costs 2 millionths a token, the same for what goes in and what comes out, which is $0.002 for 1,000 tokens. A token is a piece of a word, and 1,000 of them are about 750 words. A link has no price for use. The price of a unit is at least 1.32 times the most Bluebox accepts to pay for it, which leaves room for card fees, tax handling and disputes. For speaking that most is 45 millionths a letter, because Cartesia takes $45 for 1,000,000 letters once the letters in its monthly plan are used up. For listening it is 135 millionths a second, because the live ears of Cartesia use up three such letters each second. A call that the hosted service places itself costs 1,500 millionths a second, which is $0.09 a minute, and that pays for the phone line, the listening, the thinking and the speaking of the call, which together are counted at 800 millionths a second.

```quint
type Meter = SpokenLetters | HeardSeconds | ThoughtTokens | CallSeconds

pure val unitsValues = Set(0, 1, 60, 1000, 2000)

pure def unitPriceMicros(meter: Meter): int =
  if (meter == ThoughtTokens) 2
  else if (meter == HeardSeconds) 180
  else if (meter == CallSeconds) 1500
  else 100

pure def unitCostMicros(meter: Meter): int =
  if (meter == SpokenLetters) 45
  else if (meter == HeardSeconds) 135
  else if (meter == CallSeconds) 800
  else 1

pure def chargeMicros(meter: Meter, units: int): int =
  units * unitPriceMicros(meter)

pure def lawAUnitNeverSellsBelowItsFloor(meter: Meter): bool =
  unitPriceMicros(meter) * 100 >= unitCostMicros(meter) * 132

pure def lawWorkIsNeverFree(meter: Meter, units: int): bool =
  units > 0 implies chargeMicros(meter, units) > 0
```

### Pages show money as minutes of speech, never more than it buys

A minute of speech is about 1,000 letters. The pages say "about", because people and texts differ. A started minute is not counted, so $9 is shown as about 90 minutes, $19 as 190 and $39 as 390.

```quint
pure val lettersPerMinute = 1000
pure val microsPerMinute = 100000
pure val microsValues = Set(-1, 0, 99999, 100000, 9000000, 19000000, 39000000)

pure def aboutMinutes(micros: int): int =
  if (micros <= 0) 0 else micros / microsPerMinute

pure def lawAMinuteIsPricedLikeItsLetters(meter: Meter): bool =
  meter == SpokenLetters implies chargeMicros(meter, lettersPerMinute) == microsPerMinute

pure def lawTheShownMinutesAreCovered(micros: int): bool =
  micros >= 0 implies (
    aboutMinutes(micros) * microsPerMinute <= micros and
    micros < (aboutMinutes(micros) + 1) * microsPerMinute
  )
```

### Something is for sale only when its price is set up and what it buys is switched on

`Link` needs links switched on. `Starter`, `Creator`, `Studio` and the $10 and $25 top-ups need speaking switched on, and nothing else. The $100 top-up has a price but is not for sale yet.

```quint
pure def isOffered(thing: Item, priceReady: bool, linksOpen: bool, speakingOpen: bool): bool =
  priceReady and (
    if (thing == Link) linksOpen
    else thing != TopUp100 and speakingOpen
  )

pure def lawNothingIsSoldWhenAllIsClosed(thing: Item, priceReady: bool): bool =
  not(isOffered(thing, priceReady, false, false))

pure def lawNothingIsSoldWithoutAPrice(thing: Item, linksOpen: bool, speakingOpen: bool): bool =
  not(isOffered(thing, false, linksOpen, speakingOpen))

pure def lawMoneyForUseIsSoldOnlyWithSomethingToUse(thing: Item, priceReady: bool, linksOpen: bool): bool =
  creditMicros(thing) > 0 implies not(isOffered(thing, priceReady, linksOpen, false))
```

### A plan is open for the time that was paid, plus three days

Times are whole seconds. The three days let a card be fixed before the plan stops.

```quint
pure val graceSeconds = 259200

pure val paidUntilValues = Set(0, 1000, 300000)
pure val nowValues = Set(0, 999, 1000, 260199, 260200, 600000)

pure def planOpen(paidUntil: int, now: int): bool =
  paidUntil > 0 and now < paidUntil + graceSeconds

pure def lawAnUnpaidPlanIsNeverOpen(now: int): bool =
  not(planOpen(0, now))

pure def lawAPlanClosesAfterTheGrace(paidUntil: int, now: int): bool =
  now >= paidUntil + graceSeconds implies not(planOpen(paidUntil, now))
```

## Story: Call as myself with three minutes free

> As a person who would rather not make a phone call, I want the hosted service to make my calls for me, in a ready voice or in a copy of my own, with my first three minutes free, so that I can try it before I pay anything.

### A new person gets three minutes of calls free, once

The free time is the three minutes of [the first call](#the-first-call-is-free-and-after-it-a-plan-pays), 180 seconds of calls. It is given once to a person. A person whose earlier account is still remembered gets none again, and neither does a person who already had [the free call](../cloud/free.md) from their own iPhone. A call uses free seconds first and paid seconds after. Free time is not money: it buys nothing else and cannot be paid out.

```quint
pure val secondsValues = Set(0, 1, 60, 180, 181, 2000)
pure val freeLeftValues = Set(0, 1, 60, 180)

pure def freeSecondsFor(hadFreeTimeBefore: bool): int =
  if (hadFreeTimeBefore) 0 else freeCallSeconds

pure def freeSecondsUsed(seconds: int, freeLeft: int): int =
  if (seconds < freeLeft) seconds else freeLeft

pure def paidCallSeconds(seconds: int, freeLeft: int): int =
  seconds - freeSecondsUsed(seconds, freeLeft)

pure def lawAReturningPersonGetsNoFreeTimeAgain(hadFreeTimeBefore: bool): bool =
  freeSecondsFor(hadFreeTimeBefore) == (if (hadFreeTimeBefore) 0 else freeCallSeconds)

pure def lawFreeTimeIsNeverUsedBeyondWhatIsLeft(seconds: int, freeLeft: int): bool =
  freeSecondsUsed(seconds, freeLeft) <= freeLeft and paidCallSeconds(seconds, freeLeft) >= 0

pure def lawEverySecondIsFreeOrPaid(seconds: int, freeLeft: int): bool =
  freeSecondsUsed(seconds, freeLeft) + paidCallSeconds(seconds, freeLeft) == seconds
```

### Free seconds cost nothing, and every other second of a call is paid

A call is charged for the seconds that were not free, at the price of a call second. Seconds are counted from the moment somebody answers. A call that nobody answers costs nothing and uses no free time.

```quint
pure def callChargeMicros(seconds: int, freeLeft: int): int =
  chargeMicros(CallSeconds, paidCallSeconds(seconds, freeLeft))

pure def lawFreeTimeCostsNothing(seconds: int, freeLeft: int): bool =
  seconds <= freeLeft implies callChargeMicros(seconds, freeLeft) == 0

pure def lawAPaidSecondIsNeverFree(seconds: int, freeLeft: int): bool =
  seconds > freeLeft implies callChargeMicros(seconds, freeLeft) > 0
```

### A call starts only when a minute of it is covered, one at a time, and ends when its time is used

A call may last thirty minutes at most, and never longer than the free seconds and the paid seconds that were set aside for it. It starts only when at least one minute is covered and the account has no other call running.

Who pays is decided [as for every call](#the-first-call-is-free-and-after-it-a-plan-pays). Paid seconds come only from an open plan with a voice that has money left, and such a call uses the free seconds first. Without such a plan only the free seconds count. A plan whose money is used up gets no call, also while free seconds are left.

```quint
pure val longestCallSeconds = 1800
pure val shortestCallSeconds = 60

pure val paidForValues = Set(0, 59, 60, 1800, 5000)
pure val callsRunningValues = Set(0, 1)

pure def secondsAllowed(freeLeft: int, paidFor: int): int =
  if (freeLeft + paidFor > longestCallSeconds) longestCallSeconds else freeLeft + paidFor

pure def mayStartCall(callsRunning: int, freeLeft: int, paidFor: int): bool =
  callsRunning == 0 and secondsAllowed(freeLeft, paidFor) >= shortestCallSeconds

pure def freeSecondsOf(payer: CallPayer, freeLeft: int): int =
  if (payer == NobodyPays) 0 else freeLeft

pure def paidSecondsOf(payer: CallPayer, paidFor: int): int =
  if (payer == ThePlanPays) paidFor else 0

pure def lawNoCallStartsWhenNobodyPays(callsRunning: int, freeLeft: int, paidFor: int): bool =
  not(mayStartCall(callsRunning, freeSecondsOf(NobodyPays, freeLeft), paidSecondsOf(NobodyPays, paidFor)))

pure def lawOnlyAPlanPaysForSeconds(payer: CallPayer, paidFor: int): bool =
  payer != ThePlanPays implies paidSecondsOf(payer, paidFor) == 0

pure def lawOneCallAtATime(freeLeft: int, paidFor: int): bool =
  not(mayStartCall(1, freeLeft, paidFor))

pure def lawACallNeverRunsPastWhatIsCovered(freeLeft: int, paidFor: int): bool =
  secondsAllowed(freeLeft, paidFor) <= longestCallSeconds and
  (freeLeft >= 0 and paidFor >= 0 implies secondsAllowed(freeLeft, paidFor) <= freeLeft + paidFor)

pure def lawNoCallStartsWithoutAMinute(callsRunning: int, freeLeft: int, paidFor: int): bool =
  freeLeft + paidFor < shortestCallSeconds implies not(mayStartCall(callsRunning, freeLeft, paidFor))
```

### A hosted call opens by saying that an AI is calling

The first words of every hosted call say that an AI assistant is calling for somebody. This holds for a copied voice too.

```quint
pure val turnValues = Set(0, 1, 5)

pure def saysItIsAnAi(turn: int): bool =
  turn == 0

pure def lawTheFirstWordsSayAnAiIsCalling(turn: int): bool =
  turn == 0 implies saysItIsAnAi(turn)
```

### A hosted call is recorded only after it said so, and only its owner can listen

The first words of every hosted call also say that the call is recorded. The sound of a call is kept only when those words were spoken on it, so a call that ended before them leaves no recording. Only the account that made a call can listen to its recording or read what was said. Deleting the account deletes the recordings.

```quint
pure def keepsRecording(saidItIsRecorded: bool): bool =
  saidItIsRecorded

pure def mayHearCall(callIsTheListeners: bool): bool =
  callIsTheListeners

pure def lawNoCallIsRecordedBeforeItSaidSo(saidItIsRecorded: bool): bool =
  keepsRecording(saidItIsRecorded) implies saidItIsRecorded

pure def lawOnlyTheOwnerHearsACall(callIsTheListeners: bool): bool =
  mayHearCall(callIsTheListeners) == callIsTheListeners
```

### A hosted call goes only to an ordinary number in the United States or Canada

Emergency numbers, numbers that bill the caller extra, and numbers in other countries are never dialed. Neither is a number on [the list that nobody's Bluebox calls](../cloud/never.md): the service asks its own list before it dials.

```quint
type NumberKind = OrdinaryNumber | EmergencyNumber | PremiumNumber | AbroadNumber | NotANumber

pure def mayDial(kind: NumberKind): bool =
  kind == OrdinaryNumber

pure def lawOnlyOrdinaryNumbersAreDialed(kind: NumberKind): bool =
  mayDial(kind) implies (kind != EmergencyNumber and kind != PremiumNumber and kind != AbroadNumber and kind != NotANumber)
```

### A hosted call speaks with one of the account's voices, and a voice is copied in one way only

A hosted call has no voices of its own. It speaks with a voice that [the account's list of voices](../cloud/voices.md#ready-voices-speak-from-the-first-day-without-any-copy) shows: a ready voice, or a copy that the person made by [reading a fresh sentence out loud](../cloud/voices.md#a-voice-is-copied-only-after-the-person-reads-a-fresh-sentence-out-loud-and-agrees). That is the only way an account copies a voice, and every check, limit and deletion of a copy stands there. Who may speak with which voice is decided there too: [a ready voice speaks in the free three minutes and an own voice does not](../cloud/voices.md#ready-voices-speak-from-the-first-day-without-any-copy), an own voice needs [an open plan with a voice and money left](../cloud/voices.md#before-paying-a-person-has-one-voice-and-one-fixed-sentence-and-a-plan-with-money-opens-the-rest), and [a copy speaks only for the account that made it, and never again once it is removed](../cloud/voices.md#a-copied-voice-belongs-to-one-account-and-a-removed-voice-never-comes-back). The call looks at the voice again when somebody answers, so a voice that was removed while the phone rang says nothing. The list of calls keeps the name the voice had.

So a call adds one thing of its own: the voice has to stand on the list of the account that calls, and then `mayUseVoice` of the voices decides.

```quint
pure def speaksInACall(isOnTheAccountsList: bool, mayBeUsed: bool): bool =
  isOnTheAccountsList and mayBeUsed

pure def lawNoCallSpeaksWithAVoiceOffTheList(mayBeUsed: bool): bool =
  not(speaksInACall(false, mayBeUsed))

pure def lawAListedVoiceStillNeedsWhatTheVoicesAsk(isOnTheAccountsList: bool): bool =
  not(speaksInACall(isOnTheAccountsList, false))
```

### Hosted calls are offered only when calls and a voice to speak with are switched on

The owner opens hosted calls with [a switch of their own](../cloud/desk.md#hosted-calls-have-a-switch-of-their-own-and-need-speaking-and-listening), which counts only while speaking and listening are open and nothing is stopped. They are offered only while the phone line, the brain of the call and the voice service are set up as well.

```quint
pure def callsOffered(callsOpen: bool, speechOpen: bool): bool =
  callsOpen and speechOpen

pure def lawNoCallIsOfferedWhileCallsAreClosed(speechOpen: bool): bool =
  not(callsOffered(false, speechOpen))
```

## Story: Talk to a copy of my own voice before I sign up

> As a visitor who wonders whether a copy would really sound like me, I want to record my voice and talk with the copy for two minutes without an account, so that I can hear it before I sign up.

### A visitor's copy needs a recorded yes, and there are only so many a day

A visitor without an account can make one trial copy of their own voice from their own recording. A visitor has no account and no sentence of their own to read, so the recording counts as a yes only when the visitor says in it that Bluebox may copy the voice. One visitor can start three trials a day, and all visitors together two hundred, so that a crowd or a robot cannot run up the bill. A trial is offered only while calls and copied voices are switched on.

```quint
pure val demosPerVisitorEachDay = 3

pure val demosPerDay = 200

pure val visitorDemosTodayValues = Set(0, 2, 3)

pure val demosTodayValues = Set(0, 199, 200)

pure def mayStartDemo(consentRecorded: bool, visitorDemosToday: int, demosToday: int): bool =
  consentRecorded and visitorDemosToday < demosPerVisitorEachDay and demosToday < demosPerDay

pure def lawNoTrialCopyWithoutAYes(visitorDemosToday: int, demosToday: int): bool =
  not(mayStartDemo(false, visitorDemosToday, demosToday))

pure def lawTrialsStopAtTheLimits(consentRecorded: bool, visitorDemosToday: int, demosToday: int): bool =
  (visitorDemosToday >= demosPerVisitorEachDay or demosToday >= demosPerDay)
    implies not(mayStartDemo(consentRecorded, visitorDemosToday, demosToday))
```

### A trial copy talks for two minutes, and is then deleted

The copy speaks first, as soon as it is made, and then answers what the visitor says, in the visitor's own voice, for two minutes from the moment it was made and for at most twenty answers. This is a mock call with themselves and the demo of Bluebox: the copy says what Bluebox would do for them and invites them to sign up. After that it says nothing more and is deleted. A trial copy never makes a phone call. To have a voice that stays and to call with it, the visitor signs up and [makes a copy on the account](../cloud/voices.md), which is the only kind of copy that calls.

```quint
pure val demoSeconds = 120

pure val demoAnswers = 20

pure val secondsSinceMadeValues = Set(0, 60, 119, 120, 500)

pure val answersGivenValues = Set(0, 19, 20)

pure def mayAnswerInDemo(secondsSinceMade: int, answersGiven: int): bool =
  secondsSinceMade >= 0 and secondsSinceMade < demoSeconds and answersGiven < demoAnswers

pure def demoSecondsLeft(secondsSinceMade: int): int =
  if (secondsSinceMade < 0 or secondsSinceMade >= demoSeconds) 0 else demoSeconds - secondsSinceMade

pure def mayCallWith(voiceIsATrialCopy: bool): bool =
  not(voiceIsATrialCopy)

pure def lawATrialCopyNeverCalls(voiceIsATrialCopy: bool): bool =
  voiceIsATrialCopy implies not(mayCallWith(voiceIsATrialCopy))

pure def lawATrialEndsAfterTwoMinutes(secondsSinceMade: int, answersGiven: int): bool =
  secondsSinceMade >= demoSeconds implies not(mayAnswerInDemo(secondsSinceMade, answersGiven))

pure def lawATrialEndsAfterItsAnswers(secondsSinceMade: int): bool =
  not(mayAnswerInDemo(secondsSinceMade, demoAnswers))

pure def lawNoTimeIsLeftOnceATrialIsOver(secondsSinceMade: int, answersGiven: int): bool =
  demoSecondsLeft(secondsSinceMade) == 0 implies not(mayAnswerInDemo(secondsSinceMade, answersGiven))
```
