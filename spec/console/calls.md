# Calls From Your Own Phone

The pages for calls that Bluebox makes over a person's own phone line. The page for a call, the address book, the help and the set-up work only on the person's own Mac, where the phone line is, in the app Bluebox or in a browser. The first page of the website and the page about calls explain it to everybody else. This is the second way to call: the first is the call that [the hosted service places itself](../core/plans.md#story-call-as-myself-with-three-minutes-free), and its page, Calls, leads here with one quiet link.

One page does it all: who, what, go. Everything a person does not need for a call is behind the word "More". No page asks a person to use the Terminal. The lines for it stand only under "For developers".

The pages only show and send. Which number belongs to a name, what is said in a call, which numbers are never called and whether the line is closed is decided by the program on the Mac, by the rules in [Policy](../policy/) and [Call](../call/).

## Story: Call somebody from my own phone

> As a person who never used such a tool, I want to say who to call and what for, press Go once and read the answer, so that Bluebox does the rest, shows me whom it calls and stops the moment I say so.

### One thing is on the screen, and a call that may be on the line always comes first

A call that runs is shown before anything else, whatever else is missing, with a button to hang up that never leaves the screen. When Bluebox could not see that the line was closed, the page sends the person to their iPhone first, still offers to hang up again, and does not go on before that is settled. The other pages on the Mac show a way back to a call that runs. A Bluebox that is too old to make calls says so before it asks for anything.

Then comes the question who to call and what for. It comes before the work: a person whose Mac is not ready yet writes the wish first. What Bluebox does not do, such as an emergency, is said at once, and a wish that names nobody is asked about at once, both before any set-up. Only then the page shows what is missing: the set-up, and what the account needs, such as money. The wish stays on top all that time, also when the Mac is started again, and is never lost.

When the last thing is done, nothing goes on by itself. The page says that everything is ready, shows the wish that waits and one button, Go. A call goes out only after a press on Go that came when nothing was in the way.

One line on top always says where the person is: nobody is called yet, nobody is being called right now, on the phone now, still on it between two calls, please look at your iPhone, or the call is over. Each screen begins at its top, and on the smallest phone both lines and the button to go on are in sight at once.

```quint
type CallScreen = LineScreen | LiveScreen | TooOldScreen | AskScreen | SetUpScreen | AccountScreen | ReadyScreen | GoingOutScreen

pure def callScreen(
  maybeOnTheLine: bool,
  running: bool,
  tooOld: bool,
  wishWaits: bool,
  hasKey: bool,
  phoneReady: bool,
  accountReady: bool,
  pressedGo: bool
): CallScreen =
  if (maybeOnTheLine) LineScreen
  else if (running) LiveScreen
  else if (tooOld) TooOldScreen
  else if (not(wishWaits)) AskScreen
  else if (not(hasKey) or not(phoneReady)) SetUpScreen
  else if (not(accountReady)) AccountScreen
  else if (not(pressedGo)) ReadyScreen
  else GoingOutScreen

pure def showsHangUp(screen: CallScreen): bool =
  screen == LiveScreen or screen == LineScreen

pure def lawACallThatMayBeOnTheLineCanAlwaysBeEnded(
  maybeOnTheLine: bool,
  running: bool,
  tooOld: bool,
  wishWaits: bool,
  hasKey: bool,
  phoneReady: bool,
  accountReady: bool,
  pressedGo: bool
): bool =
  (maybeOnTheLine or running) iff
    showsHangUp(callScreen(maybeOnTheLine, running, tooOld, wishWaits, hasKey, phoneReady, accountReady, pressedGo))

pure def lawACallGoesOutOnlyWhenNothingIsInTheWay(
  maybeOnTheLine: bool,
  running: bool,
  tooOld: bool,
  wishWaits: bool,
  hasKey: bool,
  phoneReady: bool,
  accountReady: bool,
  pressedGo: bool
): bool =
  callScreen(maybeOnTheLine, running, tooOld, wishWaits, hasKey, phoneReady, accountReady, pressedGo) == GoingOutScreen implies
    (not(maybeOnTheLine) and not(running) and not(tooOld) and wishWaits and hasKey and phoneReady and accountReady)

pure def lawAWaitingWishNeverGoesOutByItself(hasKey: bool, phoneReady: bool, accountReady: bool): bool =
  callScreen(false, false, false, true, hasKey, phoneReady, accountReady, false) != GoingOutScreen

pure def lawTheWishComesBeforeTheWork(hasKey: bool, phoneReady: bool, accountReady: bool, pressedGo: bool): bool =
  callScreen(false, false, false, false, hasKey, phoneReady, accountReady, pressedGo) == AskScreen
```

### Go is the yes: the page shows whom it calls, waits a few seconds with a button to stop, and calls

The person writes who, and what for. Both may stand in one line, in either of the two. Who is a number, a name from the address book, or a business with its town. What has at most 1,000 letters. A number with too few digits is said at once, and stays in its line. The Return key makes a new line and never presses Go. The program on the Mac makes of the lines what Bluebox will do. When several places fit, the person picks one, and this press is part of Go. At most one question comes back, and a phone number is checked before it is sent. A business that was not found is said, with a way to look it up. What Bluebox does not do is said with the reason, and with what it can do instead, and the wish stays. This holds for a number that Bluebox called five times in the last day, too.

No second question comes after Go. The page of the call opens at once: each place with its name and number, at most five, what Bluebox asks for, the first sentence it says, in which it says that it is an AI, and each private detail it may tell. It says what time it is at the other end, counts three seconds down, or ten when it is night there, and then calls exactly that. How long it waits is decided by the program, by the rule in [Policy](../policy/). The button to stop is there from the first moment to the last. Stop before the call means that nobody was called, and both lines are as they were, with the place that was picked, so it is not asked again. The next Go works at once.

A person who presses everything twice never picks something they did not see: a press on a new screen counts only after seven tenths of a second. A button that ends a call counts at once. Two presses never make two calls.

A person who wants it can switch on "Ask me before each call" under "More". It is off from the start. Then the page shows the same things first, with a button that says yes, and the Mac asks for a fingerprint or the password.

The address book holds everybody Bluebox has called for the person, and those they saved. It never decides whether a call goes out. A name can be changed, and anybody can be taken off. Somebody who said never to call again is shown there, too. The name for which Bluebox calls can be changed where it is shown.

```quint
type GoDoes = StartsNothing | CountsDownAndCalls | AsksThePerson
type PressDoes = CountsAsAPress | IsTooSoon

pure val mostTaskLetters = 1000
pure val mostPlaces = 5
pure val quietMilliseconds = 700
pure val taskLettersValues = Set(0, 1, 1000, 1001)
pure val placesValues = Set(0, 1, 5, 6)
pure val sinceShownValues = Set(0, 300, 699, 700)

pure def fitsOneWish(taskLetters: int): bool =
  taskLetters >= 1 and taskLetters <= mostTaskLetters

pure def whatGoDoes(places: int, isWhatWasWritten: bool, saysItIsAnAi: bool, starting: bool, asksFirst: bool): GoDoes =
  if (starting or not(isWhatWasWritten) or not(saysItIsAnAi) or places <= 0 or places > mostPlaces) StartsNothing
  else if (asksFirst) AsksThePerson
  else CountsDownAndCalls

pure def pressOnANewScreen(sinceShown: int, endsACall: bool): PressDoes =
  if (endsACall or sinceShown >= quietMilliseconds) CountsAsAPress else IsTooSoon

pure def lawNobodyIsCalledWhoIsNotShown(places: int, isWhatWasWritten: bool, saysItIsAnAi: bool, starting: bool, asksFirst: bool): bool =
  whatGoDoes(places, isWhatWasWritten, saysItIsAnAi, starting, asksFirst) != StartsNothing implies
    (places >= 1 and places <= mostPlaces and isWhatWasWritten)

pure def lawNoCallHidesThatItIsAnAi(places: int, isWhatWasWritten: bool, starting: bool, asksFirst: bool): bool =
  whatGoDoes(places, isWhatWasWritten, false, starting, asksFirst) == StartsNothing

pure def lawNothingIsAskedUnlessThePersonWantsIt(places: int, isWhatWasWritten: bool, saysItIsAnAi: bool, starting: bool): bool =
  whatGoDoes(places, isWhatWasWritten, saysItIsAnAi, starting, false) != AsksThePerson

pure def lawAWishThatIsTooLongIsNotSent(taskLetters: int): bool =
  (taskLetters <= 0 or taskLetters > mostTaskLetters) implies not(fitsOneWish(taskLetters))

pure def lawTwoPressesNeverMakeTwoCalls(places: int, isWhatWasWritten: bool, saysItIsAnAi: bool, asksFirst: bool): bool =
  whatGoDoes(places, isWhatWasWritten, saysItIsAnAi, true, asksFirst) == StartsNothing

pure def lawASecondTapPicksNothing(sinceShown: int): bool =
  sinceShown < quietMilliseconds implies pressOnANewScreen(sinceShown, false) == IsTooSoon

pure def lawACallCanBeEndedAtOnce(sinceShown: int): bool =
  pressOnANewScreen(sinceShown, true) == CountsAsAPress
```

### The page never says that a call is over before the line is closed

A call rings until the first words are said, or until the program says what else is on the line, such as a menu or [music](../call/hold.md). That line stands on top as long as it is true. Both sides are shown as text, while they are said, and only this talk moves: the name with its number, what was asked for, how it is going and how long it lasts stay where they are. With big letters or in a low window the page leaves out what is not needed, so the last words are always whole above the button to hang up. The page calls a call over only when the program on the Mac says that it has ended.

One wish can be several calls, one after the other. The page says before the first one whether it stops at the first yes or asks them all, then which one it is, what the others gave so far and who comes next. Between two calls nothing is said to be over. The wish is over when no call runs and nobody is left to call. The person can walk away: a short sound says that the answer is there, and the name of the browser tab says it, too.

```quint
type CallMoment = RingingMoment | TalkingMoment | MaybeOnTheLineMoment | OverMoment
type WishMoment = CallingMoment | NextOneMoment | WritingMoment | AnsweredMoment

pure val saidValues = Set(0, 1, 7)
pure val waitingValues = Set(0, 1, 4)

pure def callMoment(ended: bool, hangUpUnproved: bool, said: int): CallMoment =
  if (ended) OverMoment
  else if (hangUpUnproved) MaybeOnTheLineMoment
  else if (said == 0) RingingMoment
  else TalkingMoment

pure def wishMoment(isCalling: bool, waiting: int, isWriting: bool): WishMoment =
  if (isCalling) CallingMoment
  else if (waiting > 0) NextOneMoment
  else if (isWriting) WritingMoment
  else AnsweredMoment

pure def lawOverMeansThatTheLineIsClosed(ended: bool, hangUpUnproved: bool, said: int): bool =
  callMoment(ended, hangUpUnproved, said) == OverMoment iff ended

pure def lawAnUnprovedHangUpIsSaid(said: int): bool =
  callMoment(false, true, said) == MaybeOnTheLineMoment

pure def lawAWishIsOverOnlyAfterItsLastCall(isCalling: bool, waiting: int, isWriting: bool): bool =
  wishMoment(isCalling, waiting, isWriting) == AnsweredMoment implies (not(isCalling) and waiting <= 0)
```

### The answer is the headline, and a good one needs a sentence of the other side

After a wish is over, the answer itself is the biggest thing on the page. Above it stands one of four words, always the same ones: Got it, They said no, Nobody could say, Nobody picked up. Below it stands the sentence of the other side that proves it, in their own words. Without such a sentence the page never says "Got it". What the person asked for stands with it, because an answer like "yes" says nothing a week later. While Bluebox still writes the answer down, the page says so. When there is no short answer, it says that and shows what was said. When a call could not be made at all, it says that nobody was called and what to look at. With several places the page shows one answer, one line for each place, and how many of them were called.

A person who hangs up reads what came out, too, because the other side may have agreed already. When it did, the page says that, and that it stays agreed. When the other side said nothing, nothing was agreed. In every other case the page says that nobody can know, and shows every word. Calling again is then only a small line, so that nobody books twice by accident.

When the other side said no and offered something else, the big button takes it. After an agreement, one button writes the wish to change or cancel it. Deleting a call says that only the text goes, and that what was agreed stays.

```quint
type AnswerWord = GotIt | TheySaidNo | NobodyCouldSay | NobodyPickedUp

pure def answerWord(ending: AnswerWord, hasTheirSentence: bool): AnswerWord =
  if (ending == GotIt and not(hasTheirSentence)) NobodyCouldSay else ending

pure def lawGotItNeedsTheirOwnSentence(ending: AnswerWord): bool =
  answerWord(ending, false) != GotIt

pure def lawTheirSentenceChangesNoOtherWord(ending: AnswerWord): bool =
  answerWord(ending, true) == ending

type AfterHangingUp = AgreedAlready | SaidNoAlready | NothingAgreed | NobodyKnows

pure def afterHangingUp(theySpoke: bool, word: AnswerWord): AfterHangingUp =
  if (word == GotIt) AgreedAlready
  else if (word == TheySaidNo) SaidNoAlready
  else if (not(theySpoke)) NothingAgreed
  else NobodyKnows

pure def lawAnAgreementIsNeverHiddenByHangingUp(theySpoke: bool): bool =
  afterHangingUp(theySpoke, GotIt) == AgreedAlready

pure def lawNothingAgreedIsSaidOnlyWhenTheySaidNothing(theySpoke: bool, word: AnswerWord): bool =
  afterHangingUp(theySpoke, word) == NothingAgreed implies not(theySpoke)
```

### The first call is free, and its price stands only below the answer

Before the [free call](../cloud/free.md) the page says that it is free and lasts at most three minutes, and it asks for no plan. After the call the answer is the headline, as always. Below everything that belongs to it stands one quiet line: "That was your free call. From $9 a month." When nobody was reached, the line says that the free call is still there and how many tries are left. It is never a window of its own, and no button for a plan is bigger than the ones for the answer. When the free calls of the day are used up, the page says: "Free calls are used up for today. Try tomorrow, or start for $9." The wish stays.

```quint
type QuietLine = NoQuietLine | ThatWasTheFreeCall | TheFreeCallIsStillThere | TheTriesAreUsedUp

pure val triesLeftValues = Set(0, 1, 2)

pure def quietLine(wasFree: bool, reachedSomebody: bool, triesLeft: int): QuietLine =
  if (not(wasFree)) NoQuietLine
  else if (reachedSomebody) ThatWasTheFreeCall
  else if (triesLeft > 0) TheFreeCallIsStillThere
  else TheTriesAreUsedUp

pure def lawWhoHasAPlanReadsNothingAboutFreeCalls(reachedSomebody: bool, triesLeft: int): bool =
  quietLine(false, reachedSomebody, triesLeft) == NoQuietLine

pure def lawNobodyIsToldToPayForACallThatReachedNobody(triesLeft: int): bool =
  triesLeft > 0 implies quietLine(true, false, triesLeft) == TheFreeCallIsStillThere
```

### A saved wish is one press away, and what changes each time is asked first

A person can save a wish under a name, after its answer or before a call. The page proposes a name. The wish then stands on the first page as a big button with this name. A press writes both lines again. When a day or a time stands in it, this part is marked, and the person writes what it is this time and presses Go. Without such a part the press is the Go: the page shows whom it calls, waits its few seconds with the button to stop, and calls. A saved wish can be taken away again.

```quint
type SavedPressDoes = AsksWhatIsDifferent | IsTheGo

pure def savedPress(hasAPartThatChanges: bool): SavedPressDoes =
  if (hasAPartThatChanges) AsksWhatIsDifferent else IsTheGo

pure def lawAPartThatChangesIsAlwaysAsked(hasAPartThatChanges: bool): bool =
  hasAPartThatChanges implies savedPress(hasAPartThatChanges) == AsksWhatIsDifferent
```

### Earlier calls stay on the first page until the person deletes them

Under the two lines stand the last answers, the newest first, each with who and when. A press opens the whole answer again, with every word that was said. A call that a connected AI app started is among them, too, with the name of the app. Deleting one asks once more and then takes away everything that was said in it. A call that is still running, or that may still be on the line, is not among them and cannot be deleted.

```quint
pure def isEarlierCall(ended: bool, hangUpUnproved: bool): bool =
  ended and not(hangUpUnproved)

pure def lawACallThatMayBeOnTheLineIsNeverDeleted(ended: bool): bool =
  not(isEarlierCall(ended, true))

pure def lawARunningCallIsNeverDeleted(hangUpUnproved: bool): bool =
  not(isEarlierCall(false, hangUpUnproved))
```

## Story: Get Bluebox ready to call

> As a person who never used such a tool, I want to be led through a few small steps that tell me what to press, while my first wish waits, so that my first call works without help.

### One list, one thing open at a time, each with a tick when it is done

All that is missing stands in one list and is counted once: the person connects their account, their iPhone shares its calls, Bluebox may hang up, and Bluebox may hear and speak in a call. In the [Mac app](../mac/index.md), which has already led them through the settings of the iPhone and the Mac, only the account and one press are left. A step is open only when the ones before it are done, and what is done stays done when the page or the Mac is started again. Bluebox cannot see whether the iPhone shares its calls, so the page says that the first call will show it, and the way there can be opened again. After the last tick the page says that everything is ready and waits for a press on Go. To connect the account the person says [yes in their browser](../cloud/access.md), where the same word stands as on this page. Who has a key can also paste it. It is sent once to the program on the Mac and is never shown again.

A person can hear how a call begins, without calling anybody. This stands under the help and is no step. Who hears nothing is told what to try.

The sound program that Bluebox needs is made by somebody else. The page says what it costs the easy way, never calls it free, and says that somebody can help with this one step.

On a person's own computer the way to the account is shown only in this set-up and on the page for a call, and only while something is missing there: a key, a voice, a plan or money. It is a link that opens beside the page, and nothing is sold here.

```quint
type SetUpStep = KeyStep | PhoneStep | ReadyStep

pure def setUpStep(hasKey: bool, phoneReady: bool): SetUpStep =
  if (not(hasKey)) KeyStep
  else if (not(phoneReady)) PhoneStep
  else ReadyStep

pure def phoneIsReady(mayHangUp: bool, mayHearAndSpeak: bool, iPhoneIsSet: bool): bool =
  mayHangUp and mayHearAndSpeak and iPhoneIsSet

pure def lawReadyMeansThatKeyAndPhoneAreReady(hasKey: bool, phoneReady: bool): bool =
  setUpStep(hasKey, phoneReady) == ReadyStep iff (hasKey and phoneReady)

pure def lawAPhoneThatCannotHangUpIsNotReady(mayHearAndSpeak: bool, iPhoneIsSet: bool): bool =
  not(phoneIsReady(false, mayHearAndSpeak, iPhoneIsSet))
```

## Story: Learn what a call from my own phone is and costs

> As a visitor, I want to read in a minute what these calls are, what I need, what a minute costs and what they never do, so that I can decide without asking anybody.

### What a call needs is said before anybody pays

The pages say first that [the first call is free](../core/plans.md#the-first-call-is-free-and-after-it-a-plan-pays), and then what a plan costs. A call that [the hosted service places itself](../core/plans.md#story-call-as-myself-with-three-minutes-free), from its own number, needs only a browser. A call from the person's own number needs an iPhone and a Mac with an Apple chip. The first page and the price page say both before the first button that takes money, and say as well that typed words speak in any browser. No page says that Bluebox cannot call without a Mac. The page about calls from one's own phone adds the version of macOS, and on the hosted service it leads back to the calls placed there.

### A call minute is hearing, thinking and speaking for one minute, and is never shown for less than it can cost

In a usual minute Bluebox listens for all 60 seconds and gives six short answers. That is about 400 letters to speak, and about 7,000 pieces of words to think through. Both were counted in test talks with the real brain. The prices of these come from [Plans and prices](../core/plans.md). The phone line itself is the person's own, and Bluebox charges nothing for it. The page rounds the price of a minute up to a whole cent, and the minutes a sum buys down, from 20 minutes on to full tens. It says "about", because a call in which Bluebox talks all the time costs more. Every page uses this one number for calls and says "of calls" with it, because the same money buys a different number of minutes of typed speech. The pages say nothing about waiting on hold until a real call has shown it.

```quint
pure val spokenLettersInACallMinute = 400
pure val heardSecondsInACallMinute = 60
pure val thoughtTokensInACallMinute = 7000
pure val microsInACent = 10000

pure val letterMicrosValues = Set(0, 100)
pure val secondMicrosValues = Set(0, 180)
pure val tokenMicrosValues = Set(0, 2, 3)
pure val moneyValues = Set(-1, 0, 69999, 70000, 1330000, 1400000, 9000000)
pure val minuteMicrosValues = Set(0, 70000)

pure def callMinuteUse(letterMicros: int, secondMicros: int, tokenMicros: int): int =
  spokenLettersInACallMinute * letterMicros +
  heardSecondsInACallMinute * secondMicros +
  thoughtTokensInACallMinute * tokenMicros

pure def callMinuteMicros(letterMicros: int, secondMicros: int, tokenMicros: int): int =
  ((callMinuteUse(letterMicros, secondMicros, tokenMicros) + microsInACent - 1) / microsInACent) * microsInACent

pure def paidMinutes(money: int, minuteMicros: int): int =
  if (money <= 0 or minuteMicros <= 0) 0 else money / minuteMicros

pure def callMinutes(money: int, minuteMicros: int): int =
  if (paidMinutes(money, minuteMicros) < 20) paidMinutes(money, minuteMicros)
  else (paidMinutes(money, minuteMicros) / 10) * 10

pure def lawTheShownMinuteCoversItsUse(letterMicros: int, secondMicros: int, tokenMicros: int): bool =
  (letterMicros >= 0 and secondMicros >= 0 and tokenMicros >= 0) implies (
    callMinuteMicros(letterMicros, secondMicros, tokenMicros) >= callMinuteUse(letterMicros, secondMicros, tokenMicros) and
    callMinuteMicros(letterMicros, secondMicros, tokenMicros) < callMinuteUse(letterMicros, secondMicros, tokenMicros) + microsInACent
  )

pure def lawTheShownMinutesArePaidFor(money: int, minuteMicros: int): bool =
  (money > 0 and minuteMicros > 0) implies callMinutes(money, minuteMicros) * minuteMicros <= money
```

## Story: See at once what Bluebox does for me

> As a visitor who does not like making phone calls, I want to see in ten seconds what Bluebox does and what I need for it, so that I know if it is for me.

### Calls come first, the own voice second, and the button is there only when a call could work

The first page of the website says without a click what Bluebox is, what it costs, what it needs and whether it is open. It shows made-up errands, says that they are made up, and lets the visitor throw one at the phone. The keys of that phone lead to calls to listen to, the prices, how it works, and what Bluebox cannot do yet. No page promises waiting on hold before a real call has shown it. The own voice is told as something Bluebox can do, never as the reason to come. Every page is a file with its own words, so that it can be read before anything runs, and an address that does not exist answers with 404. While the service is closed there is one button on every page, and it leads to one field: [the line](../cloud/access.md). The button that leads on is there only while the hosted service takes new people and can speak, hear and think, because a call needs all three. Before that the page says that it is not open.

```quint
pure def mayBegin(takesNewPeople: bool, stopped: bool, speaks: bool, hears: bool, thinks: bool): bool =
  takesNewPeople and not(stopped) and speaks and hears and thinks

pure def lawNobodyIsSentOffToACallThatCannotWork(takesNewPeople: bool, stopped: bool, speaks: bool, hears: bool, thinks: bool): bool =
  mayBegin(takesNewPeople, stopped, speaks, hears, thinks) implies (speaks and hears and thinks and not(stopped))
```
