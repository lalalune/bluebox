# Answer At Once

This page says how Bluebox talks while the [live ears](../cloud/ears.md) listen to a call. They hear by the meaning of the words when somebody has finished, so an answer can be ready at that moment. What every call says first stands in [Call](./index.md), and waiting for a person in [On hold](./hold.md). When the live ears are gone, the same rules go on with one heard piece at a time, and a piece counts as a turn that is over.

## Story: Answer at once, and only when they are done

> As somebody who lets Bluebox call for me, I want the other side to get one short answer the moment they have finished, and to get through when they talk over it, so that it feels like a good phone call and nobody is cut off or hung up on too early.

### A draft may be made early, but only a turn that is over is answered, and only once

The AI sentence is the first thing that is said in a call, whatever was heard before it. Everything else waits until it has been said to its end. What the other side said before it began is answered by the question behind it.

When the ears say that the other side may be done, Bluebox makes a draft of its answer and turns the first sentence into sound. Nothing of a draft is heard. When the turn is really over and its words are the same, the draft becomes the answer and is said at once. When the words are different or the other side goes on, the draft is thrown away. Only the first sentence of a draft is ever paid for as sound.

One answer is for everything that was said and not answered yet, so two turns in a row get one answer and no turn gets two. While the other side talks, no answer begins. After the call was hung up nothing is said any more.

```quint
type Opening = OpeningWaits | OpeningPlays | OpeningIsOver
type SaidFirst = NothingYet | TheAiSentence | SomethingElse
type Draft = NoDraft | DraftForAnOpenTurn | AnswerToADoneTurn
type Mouth = Silent | SaysTheOpening | SaysAnAnswer | SaysAShortLine | SaysGoodbye

type Turns = {
  opening: Opening,
  saidFirst: SaidFirst,
  mouth: Mouth,
  theyTalk: bool,
  isSettled: bool,
  isCutOff: bool,
  heard: int,
  answered: int,
  draft: Draft,
  hungUp: bool
}

pure val initial: Turns = {
  opening: OpeningWaits,
  saidFirst: NothingYet,
  mouth: Silent,
  theyTalk: false,
  isSettled: false,
  isCutOff: false,
  heard: 0,
  answered: 0,
  draft: NoDraft,
  hungUp: false
}

pure def firstOf(t: Turns, words: SaidFirst): SaidFirst =
  if (t.saidFirst == NothingYet) words else t.saidFirst

pure def mayTalk(t: Turns): bool =
  t.opening == OpeningIsOver and not(t.hungUp) and t.mouth == Silent

pure def canStartTheOpening(t: Turns, answersThem: bool): bool =
  t.opening == OpeningWaits and not(t.hungUp)

pure def startTheOpening(t: Turns, answersThem: bool): Turns =
  {
    ...t,
    opening: OpeningPlays,
    saidFirst: firstOf(t, TheAiSentence),
    mouth: SaysTheOpening,
    answered: if (answersThem) t.heard else t.answered,
    draft: if (answersThem) NoDraft else t.draft
  }

pure def canFinishTheOpening(t: Turns): bool =
  t.opening == OpeningPlays and not(t.hungUp)

pure def finishTheOpening(t: Turns): Turns =
  { ...t, opening: OpeningIsOver, mouth: Silent }

pure def canTheyBegin(t: Turns): bool = not(t.theyTalk)

pure def theyBegin(t: Turns): Turns =
  { ...t, theyTalk: true }

pure def canMakeADraft(t: Turns): bool = t.theyTalk and not(t.hungUp)

pure def makeADraft(t: Turns): Turns =
  { ...t, draft: DraftForAnOpenTurn }

pure def canThrowTheDraftAway(t: Turns): bool = t.draft != NoDraft

pure def throwTheDraftAway(t: Turns): Turns =
  { ...t, draft: NoDraft }

pure def canTheyAreDone(t: Turns, isTheSame: bool, settlesIt: bool): bool = t.theyTalk

pure def theyAreDone(t: Turns, isTheSame: bool, settlesIt: bool): Turns =
  {
    ...t,
    theyTalk: false,
    isSettled: settlesIt,
    isCutOff: false,
    heard: t.heard + 1,
    draft: if (isTheSame and t.draft == DraftForAnOpenTurn) AnswerToADoneTurn else NoDraft
  }

pure def canItWasOnlyASound(t: Turns): bool = t.theyTalk

pure def itWasOnlyASound(t: Turns): Turns =
  {
    ...t,
    theyTalk: false,
    draft: if (t.draft == DraftForAnOpenTurn) NoDraft else t.draft
  }

pure def canPrepareAnAnswer(t: Turns): bool =
  not(t.theyTalk) and not(t.hungUp) and t.draft == NoDraft and t.answered < t.heard

pure def prepareAnAnswer(t: Turns): Turns =
  { ...t, draft: AnswerToADoneTurn }

pure def canSayTheAnswer(t: Turns): bool =
  mayTalk(t) and not(t.theyTalk) and t.draft == AnswerToADoneTurn

pure def sayTheAnswer(t: Turns): Turns =
  {
    ...t,
    saidFirst: firstOf(t, SomethingElse),
    mouth: SaysAnAnswer,
    isCutOff: false,
    answered: t.heard,
    draft: NoDraft
  }

pure def canLetThemThrough(t: Turns): bool =
  t.mouth == SaysAnAnswer or t.mouth == SaysAShortLine or (t.mouth == SaysGoodbye and t.isSettled)

pure def letThemThrough(t: Turns): Turns =
  { ...t, mouth: Silent, isCutOff: t.mouth != SaysAShortLine }

pure def canGoOn(t: Turns): bool =
  mayTalk(t) and not(t.theyTalk) and t.isCutOff

pure def goOn(t: Turns): Turns =
  { ...t, mouth: SaysAnAnswer, isCutOff: false }

pure def canSayAShortLine(t: Turns): bool = mayTalk(t) and not(t.theyTalk)

pure def sayAShortLine(t: Turns): Turns =
  { ...t, saidFirst: firstOf(t, SomethingElse), mouth: SaysAShortLine }

pure def canSayGoodbye(t: Turns): bool =
  t.mouth == SaysAnAnswer and t.isSettled and not(t.hungUp)

pure def sayGoodbye(t: Turns): Turns =
  { ...t, mouth: SaysGoodbye }

pure def canSayTheLastWords(t: Turns): bool = mayTalk(t)

pure def sayTheLastWords(t: Turns): Turns =
  { ...t, saidFirst: firstOf(t, SomethingElse), mouth: SaysGoodbye, isCutOff: false, draft: NoDraft }

pure def canFallSilent(t: Turns): bool =
  t.mouth != Silent and t.mouth != SaysTheOpening

pure def fallSilent(t: Turns): Turns =
  { ...t, mouth: Silent }

pure def canHangUp(t: Turns): bool = not(t.hungUp)

pure def hangUp(t: Turns): Turns =
  { ...t, mouth: Silent, isCutOff: false, draft: NoDraft, hungUp: true }

pure def alwaysTheAiSentenceIsFirst(t: Turns): bool =
  t.saidFirst != SomethingElse

pure def alwaysNothingIsSaidBeforeTheOpening(t: Turns): bool =
  if (t.opening == OpeningWaits) (t.saidFirst == NothingYet and t.mouth == Silent and not(t.isCutOff))
  else t.saidFirst == TheAiSentence

pure def alwaysTheOpeningIsAlone(t: Turns): bool =
  t.opening == OpeningPlays implies (t.mouth == SaysTheOpening or t.hungUp)

pure def alwaysNothingIsSaidAfterHangingUp(t: Turns): bool =
  t.hungUp implies (t.mouth == Silent and t.draft == NoDraft)

pure def alwaysADraftBelongsToAnOpenTurn(t: Turns): bool =
  t.draft == DraftForAnOpenTurn implies t.theyTalk

pure def alwaysAnAnswerHasATurnToAnswer(t: Turns): bool =
  t.draft == AnswerToADoneTurn implies t.answered < t.heard

pure def alwaysNothingIsAnsweredThatNobodySaid(t: Turns): bool =
  t.answered >= 0 and t.answered <= t.heard

pure def stepADraftIsNeverHeard(before: Turns, after: Turns): bool =
  after.answered > before.answered implies
    (not(before.theyTalk) and before.draft == AnswerToADoneTurn) or before.opening == OpeningWaits

pure def stepAnAnswerBeginsOnlyWhenTheyAreDone(before: Turns, via: str, after: Turns): bool =
  (after.mouth == SaysAnAnswer and before.mouth != SaysAnAnswer) implies
    (not(before.theyTalk) and (via == "goOn" or after.answered > before.answered))

pure def stepNoTurnIsAnsweredTwice(before: Turns, after: Turns): bool =
  after.answered >= before.answered and (after.answered == before.answered or after.answered == after.heard)

pure def stepAHangUpIsForEver(before: Turns, after: Turns): bool =
  before.hungUp implies (after.hungUp and after.mouth == Silent)

pure def stepNoGoodbyeBeforeItIsSettled(before: Turns, via: str, after: Turns): bool =
  (after.mouth == SaysGoodbye and before.mouth != SaysGoodbye) implies
    (before.isSettled or via == "sayTheLastWords")

pure def sometimesADraftIsSaidTheMomentTheyAreDone(t: Turns): bool =
  t.mouth == SaysAnAnswer and t.heard == 1 and t.answered == 1

pure def sometimesTwoTurnsGetOneAnswer(t: Turns): bool =
  t.mouth == SaysAnAnswer and t.heard == 2 and t.answered == 2

pure def sometimesTheCallEndsWithAGoodbye(t: Turns): bool =
  t.mouth == SaysGoodbye and t.isSettled and t.answered == t.heard

pure val eval_witness_sometimesADraftIsSaidTheMomentTheyAreDone = (
  ("startTheOpening", true),
  "finishTheOpening",
  "theyBegin",
  "makeADraft",
  ("theyAreDone", true, false),
  "sayTheAnswer"
)

pure val eval_witness_sometimesTwoTurnsGetOneAnswer = (
  ("startTheOpening", true),
  "finishTheOpening",
  "theyBegin",
  ("theyAreDone", false, false),
  "prepareAnAnswer",
  "theyBegin",
  ("theyAreDone", false, true),
  "prepareAnAnswer",
  "sayTheAnswer"
)

pure val eval_witness_sometimesTheCallEndsWithAGoodbye = (
  ("startTheOpening", true),
  "finishTheOpening",
  "theyBegin",
  "makeADraft",
  ("theyAreDone", true, true),
  "sayTheAnswer",
  "sayGoodbye"
)
```

### They get through when they talk over Bluebox, and a short mhm does not stop it

When the other side talks while Bluebox speaks, Bluebox stops as soon as it is clear that they want to say something: the ears have written down real words, or their voice has lasted longer than a mhm, which is half a second. A mhm, an "okay" or a cough that is over before that does not stop it, and it gets no answer of its own. The AI sentence with its question is the exception: it is always said to its end. A goodbye goes on when they only say goodbye too, and stops for anything else.

People also stop for a second in the middle of what they say, for example in a phone number. When they begin again within 1.2 seconds after an answer began, they were not done: Bluebox stops at once, and the next answer is for everything they said.

When Bluebox has stopped and it was only a longer mhm or a noise, it goes on where it stopped. When it was something to answer, the rest of the old answer is dropped, and only the part that was heard is written down as said. An "okay" over the end of a question of Bluebox is the answer to it.

```quint
type TheirWords = NoWordsYet | OnlyAMhm | RealWords
type AfterTheStop = GoOnWhereItStopped | AnswerThemInstead

pure val longestMhmMillis = 500
pure val notDoneWithinMillis = 1200
pure val voicedMillisValues = Set(0, 260, 500, 501, 3000)
pure val playedMillisValues = Set(0, 1199, 1200, 9000)

pure def theyWereNotDone(theyBeginAgain: bool, playedMillis: int): bool =
  theyBeginAgain and playedMillis < notDoneWithinMillis

pure def letsThemThrough(words: TheirWords, voicedMillis: int, theyBeginAgain: bool, playedMillis: int): bool =
  words == RealWords or voicedMillis > longestMhmMillis or theyWereNotDone(theyBeginAgain, playedMillis)

pure def afterTheStop(words: TheirWords): AfterTheStop =
  if (words == RealWords) AnswerThemInstead else GoOnWhereItStopped

pure def lawAShortMhmDoesNotStopIt(words: TheirWords, voicedMillis: int, theyBeginAgain: bool, playedMillis: int): bool =
  (words != RealWords and voicedMillis <= longestMhmMillis and playedMillis >= notDoneWithinMillis) implies
    not(letsThemThrough(words, voicedMillis, theyBeginAgain, playedMillis))

pure def lawRealWordsAlwaysStopIt(voicedMillis: int, theyBeginAgain: bool, playedMillis: int): bool =
  letsThemThrough(RealWords, voicedMillis, theyBeginAgain, playedMillis)

pure def lawNobodyIsTalkedOverForLong(words: TheirWords, voicedMillis: int, theyBeginAgain: bool, playedMillis: int): bool =
  voicedMillis > longestMhmMillis implies letsThemThrough(words, voicedMillis, theyBeginAgain, playedMillis)

pure def lawWhoeverWasNotDoneGoesFirst(words: TheirWords, playedMillis: int): bool =
  playedMillis < notDoneWithinMillis implies letsThemThrough(words, 0, true, playedMillis)

pure def lawAStopForNothingLosesNothing(words: TheirWords): bool =
  words != RealWords implies afterTheStop(words) == GoOnWhereItStopped
```

### Nobody waits in silence for long, and on hold nothing is said

When the other side has finished and four seconds later nothing of the answer is to be heard, because the brain or the voice is slow, Bluebox says "One moment, please." once. When they say nothing for eight seconds after Bluebox has finished, it asks "Are you still there?" once and then waits. Both lines were fetched before the call. When somebody asked it to wait, and on hold, it says neither of them.

```quint
type QuietMove = KeepQuiet | AskForAMoment | AskWhetherTheyAreThere

pure val momentAfterMillis = 4000
pure val stillThereAfterMillis = 8000
pure val quietMillisValues = Set(0, 3999, 4000, 7999, 8000, 600000)

pure def quietMove(mustWait: bool, theyTalk: bool, owesAnAnswer: bool, wasSaid: bool, quietMillis: int): QuietMove =
  if (mustWait or theyTalk or wasSaid) KeepQuiet
  else if (owesAnAnswer and quietMillis >= momentAfterMillis) AskForAMoment
  else if (not(owesAnAnswer) and quietMillis >= stillThereAfterMillis) AskWhetherTheyAreThere
  else KeepQuiet

pure def lawOnHoldNothingIsSaid(theyTalk: bool, owesAnAnswer: bool, wasSaid: bool, quietMillis: int): bool =
  quietMove(true, theyTalk, owesAnAnswer, wasSaid, quietMillis) == KeepQuiet

pure def lawItIsAskedOnce(mustWait: bool, theyTalk: bool, owesAnAnswer: bool, quietMillis: int): bool =
  quietMove(mustWait, theyTalk, owesAnAnswer, true, quietMillis) == KeepQuiet

pure def lawNobodyIsAskedWhileTheyWaitForAnAnswer(mustWait: bool, theyTalk: bool, wasSaid: bool, quietMillis: int): bool =
  quietMove(mustWait, theyTalk, true, wasSaid, quietMillis) != AskWhetherTheyAreThere

pure def lawNobodyWaitsLongerThanEightSeconds(owesAnAnswer: bool, quietMillis: int): bool =
  quietMillis >= stillThereAfterMillis implies quietMove(false, false, owesAnAnswer, false, quietMillis) != KeepQuiet
```

### When the time is up, both sides finish their sentence first

A [free call](../cloud/free.md) ends after three minutes, and the service says when. Bluebox then finishes what it is saying and begins no new answer. When the other side is talking, it waits until they are done, but never longer than eight seconds. Then it says one short goodbye, which was fetched before the call, and hangs up. When nobody is there to hear it, because a machine talks or music plays, it hangs up without a word.

```quint
type WhenTimeIsUp = HangUpWithoutAWord | LetThemFinish | SayTheShortGoodbye

pure val mostWaitForThemMillis = 8000
pure val waitedMillisValues = Set(0, 7999, 8000, 20000)

pure def whenTimeIsUp(somebodyIsThere: bool, theyAreTalking: bool, waitedMillis: int): WhenTimeIsUp =
  if (not(somebodyIsThere)) HangUpWithoutAWord
  else if (theyAreTalking and waitedMillis < mostWaitForThemMillis) LetThemFinish
  else SayTheShortGoodbye

pure def lawNobodyIsCutOffInASentence(waitedMillis: int): bool =
  waitedMillis < mostWaitForThemMillis implies whenTimeIsUp(true, true, waitedMillis) == LetThemFinish

pure def lawNobodyHoldsTheLineByTalking(theyAreTalking: bool, waitedMillis: int): bool =
  waitedMillis >= mostWaitForThemMillis implies whenTimeIsUp(true, theyAreTalking, waitedMillis) == SayTheShortGoodbye

pure def lawAPersonAlwaysHearsAGoodbye(theyAreTalking: bool, waitedMillis: int): bool =
  whenTimeIsUp(true, theyAreTalking, waitedMillis) != HangUpWithoutAWord
```

### A goodbye comes only after they settled it, and then Bluebox hangs up

A goodbye is never the answer to a greeting, a question, an offer or a request to wait, because then the other side still expects something. It comes after they agreed, told what was asked, said no or said goodbye themselves. When the brain says goodbye too early, Bluebox leaves the goodbye out and stays on the line. After its goodbye Bluebox hangs up. When they still have something to say, it listens and answers first. The goodbye when the money or the time is used up needs no agreement.

```quint
type TheirTurn = TheyGreet | TheyAsk | TheyOffer | TheyAskToWait | TheyTellSomething | TheySayGoodbye

pure def settlesIt(turn: TheirTurn): bool =
  turn == TheyTellSomething or turn == TheySayGoodbye

pure def hangsUp(turn: TheirTurn, wantsToEnd: bool, asksThem: bool): bool =
  settlesIt(turn) and not(asksThem) and (wantsToEnd or turn == TheySayGoodbye)

pure def lawNobodyIsHungUpOnBeforeItIsSettled(turn: TheirTurn, wantsToEnd: bool, asksThem: bool): bool =
  not(settlesIt(turn)) implies not(hangsUp(turn, wantsToEnd, asksThem))

pure def lawAQuestionWaitsForItsAnswer(turn: TheirTurn, wantsToEnd: bool): bool =
  not(hangsUp(turn, wantsToEnd, true))

pure def lawTheirGoodbyeEndsTheCall(wantsToEnd: bool): bool =
  hangsUp(TheySayGoodbye, wantsToEnd, false)
```
