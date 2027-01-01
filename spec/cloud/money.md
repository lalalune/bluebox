# Money

One wallet for each account. People pay first and spend after. The one [free call](./free.md) before that is paid by Bluebox and never touches a wallet. Every amount is a whole number of millionths of a US dollar, never a fraction: one cent is 10,000. Card numbers, tax and invoices stay with Stripe.

## Story: Pay first, then use

> As a customer, I want to use only what I have paid for, see every charge once and get my money taken out only when the work succeeded, so that I can never be surprised by a bill.

### A payment counts once, and refunds and open disputes take the money back out

A payment is known by its Stripe payment id. What the service stores is always Stripe's present answer about that payment, read again after every message, so a message that comes twice, late or in the wrong order changes nothing. `asOf` says when the answer was read, and an older answer never replaces a newer one. The credit comes from our own price list and never changes. `refunded` is the running total, not a difference. While a dispute is open the whole payment is out of the wallet. If the dispute is won the money comes back.

```quint
type Payment = {
  id: str,
  credit: int,
  refunded: int,
  disputed: bool,
  asOf: int
}

type Hold = { id: int, amount: int, day: int }

type Wallet = {
  payments: List[Payment],
  holds: List[Hold],
  nextHold: int,
  used: int,
  firstDay: int,
  day: int,
  dayTotal: int,
  dayLimit: int,
  stopped: bool,
  frozen: bool
}

pure val jobsAtOnce = 4
pure val highestDayLimit = 25000000
pure val firstWeekDayLimit = 10000000

pure val initial: Wallet = {
  payments: List(),
  holds: List(),
  nextHold: 1,
  used: 0,
  firstDay: 0,
  day: 0,
  dayTotal: 0,
  dayLimit: highestDayLimit,
  stopped: false,
  frozen: false
}

pure val idValues = Set("pi_1", "pi_2", "")
pure val creditValues = Set(10000000, 20000000)
pure val refundedValues = Set(0, 5000000, 20000000)
pure val asOfValues = Set(1, 2, 3)
pure val dayValues = Set(0, 1, 7, 8)
pure val amountValues = Set(0, 3000, 5000000, 10000000, 20000000)
pure val holdIdValues = Set(1, 2, 3, 4, 5)
pure val chargeValues = Set(0, 3000, 5000000, 10000000)
pure val lostValues = Set(-1, 0, 3000, 5000000)
pure val limitValues = Set(-1, 0, 5000000, 25000000, 25000001)
pure val chargedValues = Set(0, 1000, 2000)
pure val returnedValues = Set(0, 1, 500, 1000, 2000)

pure def takenBack(p: Payment): int =
  if (p.disputed) p.credit else p.refunded

pure def paidIn(payments: List[Payment]): int =
  payments.foldl(0, (sum, p) => sum + p.credit)

pure def takenOut(payments: List[Payment]): int =
  payments.foldl(0, (sum, p) => sum + takenBack(p))

pure def heldNow(holds: List[Hold]): int =
  holds.foldl(0, (sum, h) => sum + h.amount)

pure def left(w: Wallet): int =
  paidIn(w.payments) - takenOut(w.payments) - w.used - heldNow(w.holds)

pure def shareReturned(credit: int, charged: int, returned: int): int =
  if (charged <= 0 or returned >= charged) credit
  else if (returned <= 0) 0
  else (credit * returned + charged - 1) / charged

pure def lawAShareReturnedIsNeverMoreThanTheCredit(credit: int, charged: int, returned: int): bool =
  credit >= 0 implies (
    shareReturned(credit, charged, returned) >= 0 and
    shareReturned(credit, charged, returned) <= credit
  )

pure def lawAFullRefundReturnsTheWholeCredit(credit: int, charged: int): bool =
  shareReturned(credit, charged, charged) == credit

pure def canRecordPayment(w: Wallet, id: str, credit: int, refunded: int, asOf: int, day: int): bool =
  id != "" and
  credit > 0 and
  refunded >= 0 and
  refunded <= credit and
  asOf > 0 and
  day >= 0 and
  w.payments.every(p => p.id == id implies (p.credit == credit and p.asOf < asOf))

pure def recordPayment(
  w: Wallet,
  id: str,
  credit: int,
  refunded: int,
  disputed: bool,
  asOf: int,
  day: int
): Wallet =
  if (w.payments.some(p => p.id == id))
    {
      ...w,
      payments: w.payments.listMap(p =>
        if (p.id == id) { ...p, refunded: refunded, disputed: disputed, asOf: asOf } else p
      )
    }
  else
    {
      ...w,
      payments: w.payments.append({
        id: id,
        credit: credit,
        refunded: refunded,
        disputed: disputed,
        asOf: asOf
      }),
      firstDay: if (w.payments.length() == 0) day else w.firstDay
    }

pure def alwaysEachPaymentIsWholeAndCountedOnce(w: Wallet): bool =
  w.payments.every(p =>
    p.id != "" and
    p.credit > 0 and
    p.refunded >= 0 and
    p.refunded <= p.credit and
    p.asOf > 0 and
    w.payments.select(other => other.id == p.id).length() == 1
  )

pure def stepOnlyAPaymentAddsMoney(before: Wallet, via: str, after: Wallet): bool =
  (via != "recordPayment" implies after.payments == before.payments) and
  before.payments.every(p => after.payments.some(q => q.id == p.id and q.credit == p.credit))

pure def sometimesADisputeTakesThePaymentOut(w: Wallet): bool =
  w.payments.some(p => p.disputed) and left(w) == 0

pure def sometimesAPartRefundLeavesTheRest(w: Wallet): bool =
  w.payments.some(p => p.refunded == 5000000 and p.credit == 20000000) and left(w) == 15000000

pure def sometimesUsedMoneyThatWasRefundedIsOwed(w: Wallet): bool =
  left(w) < 0

pure val eval_witness_sometimesADisputeTakesThePaymentOut = (
  ("recordPayment", "pi_1", 20000000, 0, true, 1, 0)
)

pure val eval_witness_sometimesAPartRefundLeavesTheRest = (
  ("recordPayment", "pi_1", 20000000, 0, false, 1, 0),
  ("recordPayment", "pi_1", 20000000, 5000000, false, 2, 1)
)

pure val eval_witness_sometimesUsedMoneyThatWasRefundedIsOwed = (
  ("recordPayment", "pi_1", 20000000, 0, false, 1, 0),
  ("hold", 5000000, 0),
  ("finish", 1, 5000000),
  ("recordPayment", "pi_1", 20000000, 20000000, false, 2, 1)
)
```

### Money is set aside before the work and charged once, only when the work succeeds

The highest price of a job is set aside first. A job the wallet cannot cover is refused before any work starts. When the work succeeds the real price is charged, never more than was set aside. When it fails, or the service stops halfway, all of it goes back. Each job has its own number that is never used again, so it is charged at most once. Four jobs may run at the same time, because one call listens, thinks and speaks at once. When several of them end in the same moment, each one writes its charge again until it is saved, so a crowd of small jobs cannot push out the charge of a large one.

Sound that is sent while it is still being made follows the same rule. The money for the whole text is set aside first, and the answer starts only when the first sound is there. A long text is spoken in pieces, one after the other. A piece has at most 300 letters and ends where a sentence ends, when it can. When no sound comes, everything goes back and the answer says so. When the whole text was spoken, it is charged once.

Letters whose sound was already sent are always paid, whatever breaks afterwards. It makes no difference if the listener leaves, a later piece fails, the voices are busy, the time is up, the voice is deleted, or the plan ends in the middle. When it broke off by itself, all pieces without any sound go back. A listener whose sound broke off is told that it is not whole. So nobody can hear a text for nothing by breaking its end on purpose, and leaving is never cheaper than what breaks by itself.

A listener may leave in the middle. Then the work stops and is settled in that moment, because the computers of Cloudflare drop unfinished work about 30 seconds after a listener left. Who leaves pays for the pieces that the voice service was already asked for, because it made them, and the rest goes back. That is also so for a whole file, which is sent only when all of it is there. When a whole file breaks off by itself, nothing was heard and nothing is charged.

A call is different. Bluebox begins to think and to speak while the other side is still finishing a sentence, and throws the draft away when the sentence goes on. So while an account is in a call, a piece whose sound was not sent yet is not charged when the program drops it. It counts as [dropped work](#work-that-is-dropped-costs-little-and-a-pause-is-short) instead. An account is in a call from the first paid second of live listening until 30 minutes after the last one.

Words that come from [the brain](./brain.md) follow the same rule, but nobody knows their price before the brain has counted them. So the brain has its own words about somebody who leaves.

```quint
pure def dayTotalOn(w: Wallet, day: int): int =
  if (day == w.day) w.dayTotal else 0

pure def dayLimitOn(w: Wallet, day: int): int =
  if ((w.payments.length() == 0 or day < w.firstDay + 7) and w.dayLimit > firstWeekDayLimit) firstWeekDayLimit
  else w.dayLimit

pure def findHold(holds: List[Hold], holdId: int): Hold =
  holds.select(h => h.id == holdId).nthOr(0, { id: 0, amount: 0, day: 0 })

pure def dayTotalAfter(dayTotal: int, day: int, h: Hold, unspent: int): int =
  if (h.day != day) dayTotal
  else if (unspent > dayTotal) 0
  else dayTotal - unspent

pure def canHold(w: Wallet, amount: int, day: int): bool =
  not(w.stopped) and
  not(w.frozen) and
  w.payments.every(p => not(p.disputed)) and
  w.holds.length() < jobsAtOnce and
  amount > 0 and
  amount <= left(w) and
  day >= w.day and
  dayTotalOn(w, day) + amount <= dayLimitOn(w, day)

pure def hold(w: Wallet, amount: int, day: int): Wallet =
  {
    ...w,
    holds: w.holds.append({ id: w.nextHold, amount: amount, day: day }),
    nextHold: w.nextHold + 1,
    day: day,
    dayTotal: dayTotalOn(w, day) + amount
  }

pure def canFinish(w: Wallet, holdId: int, charge: int): bool =
  charge >= 0 and w.holds.some(h => h.id == holdId and charge <= h.amount)

pure def finish(w: Wallet, holdId: int, charge: int): Wallet = {
  val h = findHold(w.holds, holdId)
  {
    ...w,
    holds: w.holds.select(other => other.id != holdId),
    used: w.used + charge,
    dayTotal: dayTotalAfter(w.dayTotal, w.day, h, h.amount - charge)
  }
}

pure def canRelease(w: Wallet, holdId: int, lost: int): bool =
  lost >= 0 and w.holds.some(h => h.id == holdId and lost <= h.amount)

pure def release(w: Wallet, holdId: int, lost: int): Wallet = {
  val h = findHold(w.holds, holdId)
  {
    ...w,
    holds: w.holds.select(other => other.id != holdId),
    dayTotal: dayTotalAfter(w.dayTotal, w.day, h, h.amount - lost)
  }
}

type SoundEnd = NoRoom | NoSound | BrokeOff | ListenerLeft | WholeSound

pure val mostPieceLetters = 300
pure val heardValues = Set(0, 1, 300, 2000)
pure val begunValues = Set(0, 1, 300, 2000)
pure val lettersValues = Set(0, 1, 300, 2000)

pure def lettersCharged(end: SoundEnd, heard: int, begun: int, letters: int, isInCall: bool): int =
  if (end == WholeSound or heard > letters) letters
  else if (end != ListenerLeft or isInCall or begun <= heard) heard
  else if (begun > letters) letters
  else begun

pure def lawSoundThatWasSentIsAlwaysPaid(
  end: SoundEnd,
  heard: int,
  begun: int,
  letters: int,
  isInCall: bool
): bool =
  heard <= letters implies lettersCharged(end, heard, begun, letters, isInCall) >= heard

pure def lawOnlyPiecesWithoutSoundGoBack(
  end: SoundEnd,
  heard: int,
  begun: int,
  letters: int,
  isInCall: bool
): bool =
  (end != WholeSound and end != ListenerLeft and heard <= letters) implies
    lettersCharged(end, heard, begun, letters, isInCall) == heard

pure def lawNoWayToBreakOffIsCheaper(
  end: SoundEnd,
  other: SoundEnd,
  heard: int,
  begun: int,
  letters: int,
  isInCall: bool
): bool =
  (end != WholeSound and other != WholeSound and other != ListenerLeft) implies
    lettersCharged(end, heard, begun, letters, isInCall) >= lettersCharged(other, heard, begun, letters, isInCall)

pure def lawNothingHeardCostsNothing(end: SoundEnd, letters: int, isInCall: bool): bool =
  (end != WholeSound and letters >= 0) implies lettersCharged(end, 0, 0, letters, isInCall) == 0

pure def lawLeavingEarlyCostsOnlyWhatHadBegun(heard: int, begun: int, letters: int): bool =
  (heard <= begun and begun <= letters) implies lettersCharged(ListenerLeft, heard, begun, letters, false) == begun

pure def lawLeavingEarlyNeverCostsMoreThanStaying(heard: int, begun: int, letters: int, isInCall: bool): bool =
  lettersCharged(ListenerLeft, heard, begun, letters, isInCall) <=
    lettersCharged(WholeSound, heard, begun, letters, isInCall)

pure def lawADraftOfACallIsNotCharged(begun: int, letters: int): bool =
  letters >= 0 implies lettersCharged(ListenerLeft, 0, begun, letters, true) == 0

pure def alwaysNobodySpendsMoreThanWasPaid(w: Wallet): bool =
  w.used >= 0 and w.used + heldNow(w.holds) <= paidIn(w.payments)

pure def alwaysJobsAreFewAndNumberedOnce(w: Wallet): bool =
  w.nextHold >= 1 and
  w.holds.length() <= jobsAtOnce and
  w.holds.every(h =>
    h.amount > 0 and
    h.id >= 1 and
    h.id < w.nextHold and
    w.holds.select(other => other.id == h.id).length() == 1
  )

pure def stepAJobStartsOnlyWithMoneyLeft(before: Wallet, via: str, after: Wallet): bool =
  via == "hold" implies (
    left(after) >= 0 and
    not(before.stopped) and
    not(before.frozen) and
    before.payments.every(p => not(p.disputed))
  )

pure def stepAFinishedJobNeverComesBack(before: Wallet, via: str, after: Wallet): bool =
  after.nextHold >= before.nextHold and
  after.holds.every(h => before.holds.includes(h) or (via == "hold" and h.id == before.nextHold))

pure def stepOnlyFinishedWorkIsCharged(before: Wallet, via: str, after: Wallet): bool =
  after.used >= before.used and
  (after.used > before.used implies (via == "finish" and after.holds.length() < before.holds.length()))

pure def sometimesAllMoneyIsUsed(w: Wallet): bool =
  w.payments.length() == 1 and left(w) == 0 and w.used > 0 and w.holds.length() == 0

pure def sometimesFourJobsRunAtOnce(w: Wallet): bool =
  w.holds.length() == 4

pure val eval_witness_sometimesAllMoneyIsUsed = (
  ("recordPayment", "pi_1", 10000000, 0, false, 1, 0),
  ("hold", 10000000, 0),
  ("finish", 1, 10000000)
)

pure val eval_witness_sometimesFourJobsRunAtOnce = (
  ("recordPayment", "pi_1", 10000000, 0, false, 1, 0),
  ("hold", 3000, 0),
  ("hold", 3000, 0),
  ("hold", 3000, 0),
  ("hold", 3000, 0)
)
```

### Text that cannot be spoken is found before anything is set aside

The service cleans a text before it counts it, with the same rule as our own voice service. Marks like `<|pause|>`, control signs and broken signs become spaces, again and again until none is left, so the text keeps its length. A text without any letter or number after that is refused, and nothing is set aside. The money for the whole text is set aside. A piece without any letter or number, like a long row of dots, is never sent to the voice service, and its letters are given back.

### A full voice service is asked again for a few seconds, and then it costs nobody anything

The voice service makes only so many sounds at once. When it is full, the job waits a quarter of a second and asks again, and each wait is twice as long as the one before. Eight seconds after the first try it stops asking and says in plain words that the voices are busy. That job is not charged and gives everything back to the day of all customers, because no computer worked for it. Each piece of a long text may wait like this. When a later piece finds no room, the sound breaks off like any other, and the pieces that were heard before it are paid. Every other job that ends without a charge is a failed one.

```quint
pure val firstWaitMillis = 250
pure val mostWaitMillis = 8000

pure val lastWaitValues = Set(0, 250, 500, 4000)
pure val triedForValues = Set(0, 1, 250, 750, 3750, 7750, 7999, 8000, 60000)

pure def nextWaitMillis(lastWait: int, triedFor: int): int = {
  val wait = if (lastWait < firstWaitMillis) firstWaitMillis else lastWait * 2
  val rest = mostWaitMillis - triedFor
  if (rest <= 0) 0
  else if (wait > rest) rest
  else wait
}

pure def countsAsFailed(end: SoundEnd, charged: int): bool = end != NoRoom and charged == 0

pure def lawNobodyWaitsLongerThanEightSeconds(lastWait: int, triedFor: int): bool =
  triedFor >= 0 implies (
    nextWaitMillis(lastWait, triedFor) >= 0 and
    (nextWaitMillis(lastWait, triedFor) > 0 implies triedFor + nextWaitMillis(lastWait, triedFor) <= mostWaitMillis)
  )

pure def lawEachWaitIsLongerUntilTheTimeIsUp(lastWait: int, triedFor: int): bool =
  lastWait >= 0 implies (
    nextWaitMillis(lastWait, triedFor) > lastWait or
    triedFor + nextWaitMillis(lastWait, triedFor) >= mostWaitMillis
  )

pure def lawAFullServiceCostsNothing(letters: int): bool =
  letters >= 0 implies (
    lettersCharged(NoRoom, 0, 0, letters, false) == 0 and
    not(countsAsFailed(NoRoom, lettersCharged(NoRoom, 0, 0, letters, false)))
  )

pure def lawBrokenSoundIsPaidOrCountsAsFailed(
  end: SoundEnd,
  heard: int,
  begun: int,
  letters: int,
  isInCall: bool
): bool =
  (heard >= 0 and letters >= 0 and end != NoRoom) implies (
    lettersCharged(end, heard, begun, letters, isInCall) > 0 or
    countsAsFailed(end, lettersCharged(end, heard, begun, letters, isInCall))
  )
```

### Work that is dropped costs little, and a pause is short

Some work costs us something and the customer nothing: a draft that a call throws away, or an answer that a stop sign of the program cut before its first word. What it really cost us stays in the day of the account and in the day of all customers, and everything else that was set aside goes back to both. So nobody can fill the day of everybody with work that never ran.

Such dropped work is free up to ten cents of what it cost us. Each minute of live listening that was paid takes one cent off again, because the price of a call already covers its drafts. When the ten cents are full, the account starts nothing new for 15 minutes. Each further pause on the same day is twice as long as the one before, and none is longer than four hours. A request that the voice service or the brain calls wrong counts as a tenth of a cent, so it takes a hundred of them. The answer says when it goes on.

What failed because of us, or of a company behind us, never counts. A call that is running is not stopped by a pause. Only when one account has dropped work for a whole dollar on one day does the pause also hold in a call.

```quint
type Waste = { today: int, sincePause: int, pauses: int, pausedUntil: int }

pure val wasteBeforeAPause = 100000
pure val mostWasteInACall = 1000000
pure val wasteCoveredByAMinute = 10000
pure val wrongRequestWaste = 1000
pure val callSeconds = 1800

pure val noWaste: Waste = { today: 0, sincePause: 0, pauses: 0, pausedUntil: 0 }

pure val wasteValues = Set(
  { today: 0, sincePause: 0, pauses: 0, pausedUntil: 0 },
  { today: 99999, sincePause: 99999, pauses: 0, pausedUntil: 0 },
  { today: 100000, sincePause: 0, pauses: 1, pausedUntil: 1000 },
  { today: 999999, sincePause: 5000, pauses: 7, pausedUntil: 20000 },
  { today: 1000000, sincePause: 0, pauses: 9, pausedUntil: 20000 }
)
pure val pausesValues = Set(0, 1, 2, 3, 4, 5, 100)
pure val nowValues = Set(0, 999, 1000, 20000)
pure val paidSecondsValues = Set(0, 1, 60)
pure val sinceListeningValues = Set(-1, 0, 1799, 1800)

pure def pauseSeconds(pauses: int): int =
  if (pauses <= 0) 900
  else if (pauses == 1) 1800
  else if (pauses == 2) 3600
  else if (pauses == 3) 7200
  else 14400

pure def afterWaste(waste: Waste, lost: int, now: int): Waste =
  if (lost <= 0) waste
  else if (waste.sincePause + lost < wasteBeforeAPause)
    { ...waste, today: waste.today + lost, sincePause: waste.sincePause + lost }
  else
    {
      today: waste.today + lost,
      sincePause: 0,
      pauses: waste.pauses + 1,
      pausedUntil: now + pauseSeconds(waste.pauses)
    }

pure def coveredBy(amount: int, paidSeconds: int): int = {
  val rest = amount - paidSeconds * wasteCoveredByAMinute / 60
  if (rest < 0) 0 else rest
}

pure def afterListening(waste: Waste, paidSeconds: int): Waste =
  {
    ...waste,
    today: coveredBy(waste.today, paidSeconds),
    sincePause: coveredBy(waste.sincePause, paidSeconds)
  }

pure def isInCall(sinceListening: int): bool = sinceListening >= 0 and sinceListening < callSeconds

pure def mustWait(waste: Waste, inCall: bool, now: int): bool =
  now < waste.pausedUntil and (not(inCall) or waste.today >= mostWasteInACall)

pure def lawAPauseIsFifteenMinutesToFourHours(pauses: int): bool =
  pauseSeconds(pauses) >= 900 and
  pauseSeconds(pauses) <= 14400 and
  pauseSeconds(pauses + 1) >= pauseSeconds(pauses)

pure def lawOurOwnFailuresStopNobody(waste: Waste, now: int): bool =
  afterWaste(waste, 0, now) == waste

pure def lawNobodyIsStoppedInTheMiddleOfACall(waste: Waste, now: int): bool =
  waste.today < mostWasteInACall implies not(mustWait(waste, true, now))

pure def lawAPauseEndsByItself(waste: Waste, inCall: bool, now: int): bool =
  now >= waste.pausedUntil implies not(mustWait(waste, inCall, now))

pure def lawPaidListeningNeverAddsWaste(waste: Waste, paidSeconds: int): bool =
  (paidSeconds >= 0 and waste.today >= 0 and waste.sincePause >= 0) implies (
    afterListening(waste, paidSeconds).today <= waste.today and
    afterListening(waste, paidSeconds).sincePause <= waste.sincePause and
    afterListening(waste, paidSeconds).pausedUntil == waste.pausedUntil
  )
```

### Daily limits, the customer's stop and the owner's freeze refuse new work at once

An account may use $25 a day, and $10 a day until seven days after its first payment. The customer can choose a lower limit. Work that failed or was dropped counts to it with what it cost us. Stop is the customer's own switch. Freeze is the owner's. Either one refuses the next job, and neither takes money. Stop always works. Starting again and changing the limit work 30 times in ten minutes.

```quint
pure def canSetDayLimit(w: Wallet, limit: int): bool =
  limit >= 0 and limit <= highestDayLimit and limit != w.dayLimit

pure def setDayLimit(w: Wallet, limit: int): Wallet = { ...w, dayLimit: limit }

pure def canStop(w: Wallet): bool = not(w.stopped)
pure def stop(w: Wallet): Wallet = { ...w, stopped: true }
pure def canResume(w: Wallet): bool = w.stopped
pure def resume(w: Wallet): Wallet = { ...w, stopped: false }
pure def canFreeze(w: Wallet): bool = not(w.frozen)
pure def freeze(w: Wallet): Wallet = { ...w, frozen: true }
pure def canUnfreeze(w: Wallet): bool = w.frozen
pure def unfreeze(w: Wallet): Wallet = { ...w, frozen: false }

pure def alwaysTheDayIsCountedFromZero(w: Wallet): bool =
  w.day >= 0 and
  w.firstDay >= 0 and
  w.dayTotal >= 0 and
  w.dayLimit >= 0 and
  w.dayLimit <= highestDayLimit

pure def stepADayNeverPassesItsLimit(before: Wallet, via: str, after: Wallet): bool =
  after.day >= before.day and
  (via == "hold" implies (
    after.dayTotal <= after.dayLimit and
    (after.day < after.firstDay + 7 implies after.dayTotal <= firstWeekDayLimit)
  ))

pure def stepAStopTakesNoMoney(before: Wallet, via: str, after: Wallet): bool =
  (via == "stop" or via == "freeze" or via == "resume" or via == "unfreeze") implies
    left(after) == left(before)
```

### A hold or a debt comes back with the person

Deleting an account does not lift a hold or pay a debt. When an account that ever paid, was held or used free call time is deleted, a keyed fingerprint of its email stays for 180 days, and longer while there is a hold or a debt. When somebody opens a new account with the same email and the old one was on hold, in a dispute or below zero, the new account starts on hold and the owner is told. Nobody else is held. Only the owner lifts the hold.

```quint
pure val rememberedDays = 180
pure val closedDayValues = Set(0, 1, 100)
pure val todayValues = Set(0, 1, 180, 181, 280, 400)
pure val followsValues = Set(true, false)

pure def followsThePerson(w: Wallet): bool =
  w.frozen or w.payments.some(p => p.disputed) or left(w) < 0

pure def staysRemembered(closedDay: int, today: int, follows: bool): bool =
  follows or today < closedDay + rememberedDays

pure def lawAHoldIsNeverForgotten(closedDay: int, today: int): bool =
  staysRemembered(closedDay, today, true)

pure def lawAPersonWhoOwesNothingIsForgotten(closedDay: int, today: int): bool =
  today >= closedDay + rememberedDays implies not(staysRemembered(closedDay, today, false))
```

## Story: Buy a plan or a top-up and get exactly that

> As a customer, I want one payment on Stripe's page to give me the one thing I bought, and a refund or a dispute to take exactly that thing away, so that what I can use always matches what I really paid.

### Only the whole price of one thing counts

Stripe's answer about a payment is used only when it shows one thing from our price list, once, at our own price in dollars, paid in full, with no discount and nothing taken from an older balance at Stripe. Tax on top and other currencies change nothing, because the credit never comes from the amount that was charged. Anything else adds nothing and is shown to the owner, until the owner says it is taken care of. What a payment bought is decided once and never again. What a plan is, is kept from the order that opened it. So a price that is taken out of the settings or replaced is no longer sold, and a person who already has that plan keeps getting what they pay for.

```quint
pure val listPriceValues = Set(0, 500, 1900)
pure val unitCentsValues = Set(0, 190, 500, 1900)
pure val countValues = Set(0, 1, 2)
pure val discountValues = Set(0, 500)
pure val totalValues = Set(0, 1900, 2280)
pure val receivedValues = Set(0, 1500, 1900, 2280)

pure def isWholePrice(
  listPrice: int,
  unitCents: int,
  count: int,
  discount: int,
  total: int,
  received: int
): bool =
  listPrice > 0 and
  unitCents == listPrice and
  count == 1 and
  discount == 0 and
  total > 0 and
  received >= total

pure val rememberedValues = Set("", "Creator", "Link")
pure val soldNowValues = Set("", "Creator", "Link")
pure val soldLaterValues = Set("", "Creator", "Link")

pure def boughtAs(remembered: str, soldNow: str): str =
  if (remembered != "") remembered else soldNow

pure def lawAPlanStaysWhatItWasWhenBought(remembered: str, soldNow: str, soldLater: str): bool =
  remembered != "" implies boughtAs(remembered, soldNow) == boughtAs(remembered, soldLater)

pure def lawNothingReceivedCountsForNothing(
  listPrice: int,
  unitCents: int,
  count: int,
  discount: int,
  total: int,
  received: int
): bool =
  received <= 0 implies not(isWholePrice(listPrice, unitCents, count, discount, total, received))

pure def lawLessThanOneWholePriceNeverCounts(
  listPrice: int,
  unitCents: int,
  count: int,
  discount: int,
  total: int,
  received: int
): bool =
  (unitCents != listPrice or count != 1 or discount != 0 or received < total) implies
    not(isWholePrice(listPrice, unitCents, count, discount, total, received))
```

### A top-up is sold only to somebody who can use it

Speaking needs an open plan that includes a voice. So a top-up is sold only while such a plan is open. Without one, or with a `Link` plan, the page shows no top-up and the service refuses to sell one. An order for a top-up runs out at Stripe about 30 minutes after it was made, which is the shortest time Stripe allows, so it can hardly be paid after the plan has ended. Money that was added before stays when the plan ends, and works again with the next plan.

```quint
pure val includedVoicesValues = Set(0, 1, 3, 10)

pure def mayBuyNow(isMonthly: bool, hasOpenPlan: bool, includedVoices: int): bool =
  isMonthly or (hasOpenPlan and includedVoices > 0)

pure def lawNoTopUpWithoutAPlan(includedVoices: int): bool =
  not(mayBuyNow(false, false, includedVoices))

pure def lawNoTopUpForAPlanWithoutAVoice(hasOpenPlan: bool): bool =
  not(mayBuyNow(false, hasOpenPlan, 0))

pure def lawAPlanIsSoldWithoutAPlan(includedVoices: int): bool =
  mayBuyNow(true, false, includedVoices)
```

### A lost dispute returns the whole payment, and the account waits for the owner

A dispute counts as open until Stripe says it was won, closed without a claim, or prevented. A word we do not know counts as open. A lost dispute returns the whole payment. The account is put on hold when a dispute is lost, and as soon as a dispute opens on a payment that gave no money to spend, because the wallet cannot refuse work for that payment by itself. Only the owner lifts the hold.

```quint
type DisputeState = NoDispute | OpenDispute | LostDispute

pure val statusValues = Set("won", "lost", "needs_response", "warning_closed", "prevented", "new_word")

pure def disputeState(status: str): DisputeState =
  if (status == "won" or status == "warning_closed" or status == "prevented") NoDispute
  else if (status == "lost") LostDispute
  else OpenDispute

pure def worstDispute(statuses: List[str]): DisputeState =
  if (statuses.some(status => disputeState(status) == OpenDispute)) OpenDispute
  else if (statuses.some(status => disputeState(status) == LostDispute)) LostDispute
  else NoDispute

pure def returnedNow(charged: int, returned: int, dispute: DisputeState): int =
  if (dispute == LostDispute or returned > charged) charged else returned

pure def putsOnHold(dispute: DisputeState, givesMoney: bool): bool =
  dispute == LostDispute or (dispute == OpenDispute and not(givesMoney))

pure def lawALostDisputeReturnsTheWholeCredit(credit: int, charged: int, returned: int): bool =
  shareReturned(credit, charged, returnedNow(charged, returned, LostDispute)) == credit

pure def lawNoMoreIsReturnedThanWasCharged(charged: int, returned: int, dispute: DisputeState): bool =
  returnedNow(charged, returned, dispute) <= charged

pure def lawAPaymentWithoutADisputeHoldsNobody(givesMoney: bool): bool =
  not(putsOnHold(NoDispute, givesMoney))
```

### Test payments buy only for the owner

Stripe has test keys that take test cards. While a test key is in use only the owner can buy, and sign-ups cannot open. The owner page says that payments are tests.

```quint
pure def mayBuy(testPayments: bool, isOwner: bool): bool =
  not(testPayments) or isOwner

pure def lawATestCardBuysNothingForAStranger(testPayments: bool): bool =
  testPayments implies not(mayBuy(testPayments, false))

pure def lawRealPaymentsAreForEverybody(isOwner: bool): bool =
  mayBuy(false, isOwner)
```

### Plan time is paid time that was not given back

Each plan payment opens the time Stripe wrote on its invoice. A full refund or a dispute closes that time again. A part refund leaves the plan open, because the owner chose to give back only a part. The plan is open until the latest time that still counts.

Stripe would charge the card again next month, whatever was given back. So the service ends the plan at Stripe by itself as soon as money of the present month goes back. A full refund or a lost dispute ends it at once. After a part refund it ends with the month that was paid. A refund for a month that is over changes nothing at Stripe. Each refund does this once. So somebody who takes the plan up again on Stripe's page keeps it.

```quint
type PlanPayment = { paidUntil: int, charged: int, returned: int, disputed: bool }

pure val limitTimeValues = Set(0, 1000, 2000)
pure val planPaymentsValues = Set(
  List(),
  List({ paidUntil: 1000, charged: 500, returned: 0, disputed: false }),
  List({ paidUntil: 1000, charged: 500, returned: 500, disputed: false }),
  List(
    { paidUntil: 2000, charged: 500, returned: 0, disputed: true },
    { paidUntil: 1000, charged: 500, returned: 200, disputed: false }
  )
)

pure def opensTime(p: PlanPayment): bool = not(p.disputed) and p.returned < p.charged

pure def planPaidUntil(planPayments: List[PlanPayment]): int =
  planPayments.foldl(0, (latest, p) => if (opensTime(p) and p.paidUntil > latest) p.paidUntil else latest)

pure def lawAPlanNeverPassesTheTimeThatStillCounts(planPayments: List[PlanPayment], limitTime: int): bool =
  (limitTime >= 0 and planPayments.every(p => opensTime(p) implies p.paidUntil <= limitTime)) implies
    planPaidUntil(planPayments) <= limitTime

pure def lawPaidTimeIsNeverCutShort(planPayments: List[PlanPayment]): bool =
  planPayments.every(p => opensTime(p) implies p.paidUntil <= planPaidUntil(planPayments))

type PlanEnd = KeepsRunning | EndsWithTheMonth | EndsAtOnce

pure val returnedBeforeValues = Set(0, 1, 500, 1000)
pure val paidUntilValues = Set(0, 1000, 2000)

pure def planEnd(charged: int, returnedBefore: int, returned: int, paidUntil: int, now: int): PlanEnd =
  if (returned <= returnedBefore or paidUntil <= now) KeepsRunning
  else if (returned >= charged) EndsAtOnce
  else EndsWithTheMonth

pure def lawNobodyIsChargedAgainAfterARefund(
  charged: int,
  returnedBefore: int,
  returned: int,
  paidUntil: int,
  now: int
): bool =
  (returned > returnedBefore and paidUntil > now) implies
    planEnd(charged, returnedBefore, returned, paidUntil, now) != KeepsRunning

pure def lawAFullRefundEndsThePlanAtOnce(charged: int, returnedBefore: int, paidUntil: int, now: int): bool =
  (charged > returnedBefore and paidUntil > now) implies
    planEnd(charged, returnedBefore, charged, paidUntil, now) == EndsAtOnce

pure def lawOneRefundEndsAPlanOnlyOnce(charged: int, returned: int, paidUntil: int, now: int): bool =
  planEnd(charged, returned, returned, paidUntil, now) == KeepsRunning

pure def lawAPlanWithNothingPaidIsClosed(planPayments: List[PlanPayment]): bool =
  planPayments.every(p => not(opensTime(p))) implies planPaidUntil(planPayments) == 0
```
