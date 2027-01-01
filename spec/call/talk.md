# Who Talks When

This page says in which order Bluebox talks on a real line: what comes first, what is answered and what is thrown away. How a call begins and ends stands in [Call](./index.md), waiting for a person in [On hold](./hold.md).

## Story: Talk in a call like somebody who listens

> As somebody who lets Bluebox call for me, I want the other side to hear first that an AI calls, and then one answer at a time to what they said last, so that nobody is fooled and nobody talks past the other.

### The AI sentence comes first, and then one answer at a time to everything that was said since the last one

The first thing Bluebox says in a call is the AI sentence. It does not matter what was heard before, and how slow the ears, the brain or the voice are. Until that sentence has been said to its end, everything else waits: an answer, "One moment, please", the request to say it again and the goodbye. When the other side begins to talk at the moment when the AI sentence would begin, Bluebox lets them finish and begins then. When it was never said, there is no goodbye either: Bluebox hangs up without a word. The tones and words for a machine that asks for them stand in [On hold](./hold.md), and so does the new person after a wait, for whom all this starts again.

After it there is never more than one answer on its way. An answer is for everything that the other side said since the last one. When they say more while an answer is being made or waits for its sound, that answer is thrown away, and a new one is made for the old words and the new ones together. A sentence that is being spoken is finished, and what was planned behind it is dropped. An answer that is ready while the other side talks waits until they have finished. If that was only noise, it is made again and then said, whatever is heard. So no answer comes late, none is said twice, and no question is lost behind an old answer. Only what was really said is written down as said.

```quint
type Opening = OpeningWaits | OpeningPlays | OpeningIsOver
type SaidFirst = NothingYet | TheAiSentence | SomethingElse

type Talk = {
  opening: Opening,
  saidFirst: SaidFirst,
  heard: int,
  answered: int,
  making: int
}

pure val initial: Talk = {
  opening: OpeningWaits,
  saidFirst: NothingYet,
  heard: 0,
  answered: 0,
  making: 0
}

pure def firstOf(t: Talk, words: SaidFirst): SaidFirst =
  if (t.saidFirst == NothingYet) words else t.saidFirst

pure def canStartTheOpening(t: Talk): bool = t.opening == OpeningWaits

pure def startTheOpening(t: Talk): Talk =
  { ...t, opening: OpeningPlays, saidFirst: firstOf(t, TheAiSentence) }

pure def canFinishTheOpening(t: Talk, answersThem: bool): bool = t.opening == OpeningPlays

pure def finishTheOpening(t: Talk, answersThem: bool): Talk =
  {
    ...t,
    opening: OpeningIsOver,
    answered: if (answersThem) t.heard else t.answered,
    making: if (answersThem) 0 else t.making
  }

pure def canHearMore(t: Talk): bool = true

pure def hearMore(t: Talk): Talk =
  { ...t, heard: t.heard + 1, making: 0 }

pure def canMakeAnAnswer(t: Talk): bool =
  t.making == 0 and t.answered < t.heard

pure def makeAnAnswer(t: Talk): Talk =
  { ...t, making: t.heard }

pure def canThrowTheAnswerAway(t: Talk): bool = t.making > 0

pure def throwTheAnswerAway(t: Talk): Talk =
  { ...t, making: 0 }

pure def canSayTheAnswer(t: Talk): bool =
  t.opening == OpeningIsOver and t.making > 0

pure def sayTheAnswer(t: Talk): Talk =
  { ...t, saidFirst: firstOf(t, SomethingElse), answered: t.making, making: 0 }

pure def canSaySomethingElse(t: Talk): bool = t.opening == OpeningIsOver

pure def saySomethingElse(t: Talk): Talk =
  { ...t, saidFirst: firstOf(t, SomethingElse) }

pure def alwaysTheAiSentenceIsFirst(t: Talk): bool =
  t.saidFirst != SomethingElse

pure def alwaysNothingIsSaidBeforeTheOpening(t: Talk): bool =
  (t.opening == OpeningWaits) iff (t.saidFirst == NothingYet)

pure def alwaysTheOneAnswerIsForTheLastWords(t: Talk): bool =
  t.making == 0 or (t.making == t.heard and t.making > t.answered)

pure def alwaysNothingIsAnsweredThatNobodySaid(t: Talk): bool =
  t.answered >= 0 and t.answered <= t.heard

pure def stepAnAnswerIsForEverythingNotYetAnswered(before: Talk, via: str, after: Talk): bool =
  via == "sayTheAnswer" implies (before.answered < before.heard and after.answered == before.heard)

pure def stepNothingIsAnsweredTwice(before: Talk, after: Talk): bool =
  after.answered >= before.answered and (after.answered == after.heard or after.answered == before.answered)

pure def stepNewWordsThrowTheOldAnswerAway(before: Talk, via: str, after: Talk): bool =
  via == "hearMore" implies (after.making == 0 and after.heard > after.answered)

pure def stepTheOpeningIsSaidOnce(before: Talk, after: Talk): bool =
  (before.opening == OpeningIsOver implies after.opening == OpeningIsOver) and
  (before.opening == OpeningPlays implies after.opening != OpeningWaits)

pure def sometimesAnOldAnswerIsThrownAwayAndBothQuestionsAreAnswered(t: Talk): bool =
  t.opening == OpeningIsOver and t.heard >= 2 and t.answered == t.heard

pure def sometimesTheOpeningAnswersTheirHello(t: Talk): bool =
  t.opening == OpeningIsOver and t.heard == 1 and t.answered == 1

pure val eval_witness_sometimesAnOldAnswerIsThrownAwayAndBothQuestionsAreAnswered = (
  "startTheOpening",
  ("finishTheOpening", true),
  "hearMore",
  "makeAnAnswer",
  "hearMore",
  "makeAnAnswer",
  "sayTheAnswer"
)

pure val eval_witness_sometimesTheOpeningAnswersTheirHello = (
  "hearMore",
  "startTheOpening",
  ("finishTheOpening", true)
)
```
