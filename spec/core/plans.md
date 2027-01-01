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

Speaking costs 100 millionths of a dollar a letter, which is $0.10 for 1,000 letters. Listening costs 180 millionths a second, live and for files, started seconds counted whole, which is $0.0108 a minute. Thinking costs 2 millionths a token, the same for what goes in and what comes out, which is $0.002 for 1,000 tokens. A token is a piece of a word, and 1,000 of them are about 750 words. A link has no price for use. The price of a unit is at least 1.32 times the most Bluebox accepts to pay for it, which leaves room for card fees, tax handling and disputes. For speaking that most is 45 millionths a letter, because Cartesia takes $45 for 1,000,000 letters once the letters in its monthly plan are used up. For listening it is 135 millionths a second, because the live ears of Cartesia use up three such letters each second.

```quint
type Meter = SpokenLetters | HeardSeconds | ThoughtTokens

pure val unitsValues = Set(0, 1, 60, 1000, 2000)

pure def unitPriceMicros(meter: Meter): int =
  if (meter == ThoughtTokens) 2
  else if (meter == HeardSeconds) 180
  else 100

pure def unitCostMicros(meter: Meter): int =
  if (meter == SpokenLetters) 45
  else if (meter == HeardSeconds) 135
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

## Story: Call as myself with fifteen minutes free

> As a person who would rather not make a phone call, I want the hosted service to make my calls in my own voice, with my first fifteen minutes free, so that I can try it before I pay anything.

### A new person gets fifteen minutes of calls free, once

The free time is 900 seconds of calls. It is given once to a person. A person whose earlier account is still remembered gets none again. A call uses free seconds first and paid seconds after. Free time is not money: it buys nothing else and cannot be paid out.

```quint
pure val freeCallSeconds = 900

pure val secondsValues = Set(0, 1, 60, 900, 901, 2000)
pure val freeLeftValues = Set(0, 1, 60, 900)

pure def freeSecondsFor(hadAnAccountBefore: bool): int =
  if (hadAnAccountBefore) 0 else freeCallSeconds

pure def freeSecondsUsed(seconds: int, freeLeft: int): int =
  if (seconds < freeLeft) seconds else freeLeft

pure def paidCallSeconds(seconds: int, freeLeft: int): int =
  seconds - freeSecondsUsed(seconds, freeLeft)

pure def lawAReturningPersonGetsNoFreeTimeAgain(hadAnAccountBefore: bool): bool =
  freeSecondsFor(hadAnAccountBefore) == (if (hadAnAccountBefore) 0 else 900)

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

```quint
pure val longestCallSeconds = 1800
pure val shortestCallSeconds = 60

pure val paidForValues = Set(0, 59, 60, 1800, 5000)
pure val callsRunningValues = Set(0, 1)

pure def secondsAllowed(freeLeft: int, paidFor: int): int =
  if (freeLeft + paidFor > longestCallSeconds) longestCallSeconds else freeLeft + paidFor

pure def mayStartCall(callsRunning: int, freeLeft: int, paidFor: int): bool =
  callsRunning == 0 and secondsAllowed(freeLeft, paidFor) >= shortestCallSeconds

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

Emergency numbers, numbers that bill the caller extra, and numbers in other countries are never dialed.

```quint
type NumberKind = OrdinaryNumber | EmergencyNumber | PremiumNumber | AbroadNumber | NotANumber

pure def mayDial(kind: NumberKind): bool =
  kind == OrdinaryNumber

pure def lawOnlyOrdinaryNumbersAreDialed(kind: NumberKind): bool =
  mayDial(kind) implies (kind != EmergencyNumber and kind != PremiumNumber and kind != AbroadNumber and kind != NotANumber)
```

### A hosted copy of a voice needs its owner's recorded yes, and speaks only for its owner

An account can hold one copy of its owner's voice, made free from the owner's own recording. The recording counts as a yes only when the owner says in it that Bluebox may copy the voice. Deleting the account deletes the copy. A copied voice is used only in calls of the account that made it. The preset voices are for everyone.

```quint
pure val voiceCopiesPerAccount = 1

pure val copiesHeldValues = Set(0, 1, 2)

pure def mayCopyVoice(consentRecorded: bool, copiesHeld: int): bool =
  consentRecorded and copiesHeld < voiceCopiesPerAccount

pure def maySpeakAs(voiceIsACopy: bool, voiceIsTheCallers: bool): bool =
  not(voiceIsACopy) or voiceIsTheCallers

pure def lawNoVoiceIsCopiedWithoutAYes(copiesHeld: int): bool =
  not(mayCopyVoice(false, copiesHeld))

pure def lawAnAccountHoldsOneCopy(consentRecorded: bool, copiesHeld: int): bool =
  copiesHeld >= voiceCopiesPerAccount implies not(mayCopyVoice(consentRecorded, copiesHeld))

pure def lawACopiedVoiceSpeaksOnlyForItsOwner(voiceIsTheCallers: bool): bool =
  maySpeakAs(true, voiceIsTheCallers) == voiceIsTheCallers and maySpeakAs(false, voiceIsTheCallers)
```

### Hosted calls are offered only when calls and a voice to speak with are switched on

```quint
pure def callsOffered(callsOpen: bool, speechOpen: bool): bool =
  callsOpen and speechOpen

pure def lawNoCallIsOfferedWhileCallsAreClosed(speechOpen: bool): bool =
  not(callsOffered(false, speechOpen))
```

## Story: Talk to a copy of my own voice before I sign up

> As a visitor who wonders whether a copy would really sound like me, I want to record my voice and talk with the copy for two minutes without an account, so that I can hear it before I sign up.

### A visitor's copy needs the same recorded yes, and there are only so many a day

A visitor without an account can make one trial copy of their own voice from their own recording. It needs the same spoken yes as a copy on an account. One visitor can start three trials a day, and all visitors together two hundred, so that a crowd or a robot cannot run up the bill. A trial is offered only while calls and copied voices are switched on.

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

The copy answers what the visitor says, in the visitor's own voice, for two minutes from the moment it was made and for at most twenty answers. After that it says nothing more and is deleted. A trial copy never makes a phone call. To keep a voice and call with it, the visitor signs up and records it on the account.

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
