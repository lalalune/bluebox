# The Brain

The brain gives the next words in a conversation. A call needs three things from hosted Bluebox: it [hears](../core/plans.md), it thinks, and it [speaks](./voices.md). The brain is the second. It is one model at one address, `POST /v1/chat/completions`, in the shape that programs written for OpenAI already use. The only name it answers to is `bluebox-brain`. The model behind it is `gpt-oss-120b`. It runs at Cloudflare or at Cerebras, and what is asked and answered passes through the one that the owner picked.

## Story: Let my calls think with the same key

> As a customer, I want to send what was said and get the next words back at once, with the same key and the same wallet as my voice, so that one place does all the work of a call and I pay only for whole answers.

### The owner picks who runs the brain, and nothing changes over by itself

The owner picks `cloudflare` or `cerebras`. Both run the same model at the same price, and an answer looks the same from either. While nothing is picked, or a name that is not known, thinking stays closed. The other one never steps in, not when an answer fails and not in the middle of one.

Both think before they answer, and nobody hears that. Cerebras is fast, so there the brain may think with medium effort: it then agrees to fewer wrong things and still says its first word after about a quarter of a second. Cloudflare is slower, and a call waits three and a half seconds for a sign, so there the brain thinks only a little.

```quint
type Effort = LittleEffort | MediumEffort

pure val pickedValues = Set("", "cloudflare", "cerebras", "Cloudflare", "another")

pure def pickedBrainIsReady(picked: str, cloudflareIsReady: bool, cerebrasIsReady: bool): bool =
  if (picked == "cloudflare") cloudflareIsReady
  else if (picked == "cerebras") cerebrasIsReady
  else false

pure def effortOf(picked: str): Effort =
  if (picked == "cerebras") MediumEffort else LittleEffort

pure def lawWithoutAPickNoBrainAnswers(picked: str, cloudflareIsReady: bool, cerebrasIsReady: bool): bool =
  (picked != "cloudflare" and picked != "cerebras") implies
    not(pickedBrainIsReady(picked, cloudflareIsReady, cerebrasIsReady))

pure def lawTheOtherBrainNeverStepsIn(cloudflareIsReady: bool, cerebrasIsReady: bool): bool =
  not(pickedBrainIsReady("cloudflare", false, cerebrasIsReady)) and
  not(pickedBrainIsReady("cerebras", cloudflareIsReady, false))
```

### A question and its answer have a most, and their highest price is set aside first

Only text goes in and only text comes out. A question is everything that was said so far, with the instructions. It may have 16,000 tokens, counted as four bytes each, so 64,000 bytes. An answer may have 800 tokens. A program may ask for fewer.

The brain thinks before its first word, and that costs tokens, too. For that it gets 2,000 more, always on top of the answer, however short the answer may be. Without this room a short answer would be empty, because the thinking had used it up. What the brain does not need for thinking it may use for words, so an answer can become a little longer than a program asked for, but both together never pass their most.

Nobody knows the exact number of tokens before the brain has counted them, but a token is never shorter than one byte. So the service sets aside one token for each byte of the question, 256 for what the brain adds around it, the most the answer may have, and the room for thinking. What was not used goes back when the answer ends. A question that is too long, or that the wallet cannot cover, is refused before the brain is asked.

```quint
pure val bytesPerToken = 4
pure val mostQuestionTokens = 16000
pure val mostAnswerTokens = 800
pure val thinkingTokens = 2000
pure val frameTokens = 256

pure val questionBytesValues = Set(-1, 0, 1, 64000, 64001)
pure val askedTokensValues = Set(-1, 0, 1, 799, 800, 801)

pure def questionFits(questionBytes: int): bool =
  questionBytes > 0 and questionBytes <= mostQuestionTokens * bytesPerToken

pure def answerTokens(askedTokens: int): int =
  if (askedTokens < 1 or askedTokens > mostAnswerTokens) mostAnswerTokens else askedTokens

pure def answerAndThinkingTokens(askedTokens: int): int =
  answerTokens(askedTokens) + thinkingTokens

pure def tokensSetAside(questionBytes: int, askedTokens: int): int =
  questionBytes + frameTokens + answerAndThinkingTokens(askedTokens)

pure def lawAnAnswerNeverPassesItsMost(askedTokens: int): bool =
  answerTokens(askedTokens) >= 1 and
  answerTokens(askedTokens) <= mostAnswerTokens and
  (askedTokens >= 1 implies answerTokens(askedTokens) <= askedTokens)

pure def lawThinkingTakesNothingFromTheAnswer(askedTokens: int): bool =
  answerAndThinkingTokens(askedTokens) - thinkingTokens == answerTokens(askedTokens) and
  answerAndThinkingTokens(askedTokens) <= mostAnswerTokens + thinkingTokens

pure def lawEachByteAndTheWholeAnswerAreSetAside(questionBytes: int, askedTokens: int): bool =
  questionFits(questionBytes) implies
    tokensSetAside(questionBytes, askedTokens) > questionBytes + answerAndThinkingTokens(askedTokens)
```

### Thinking is open exactly while speaking is, and costs what the brain counted

It needs the same open plan and the same money as speaking, or the one [free call](./free.md), and the owner has no extra switch for it. While no brain is set up it stays closed.

The money is set aside first, and the answer starts only when the first word is there. When no word comes, everything goes back and the answer says so. That is also so when the brain used up all its tokens for thinking and had none left for a word. The job is charged once, when the last word has left the brain. The price is the number of tokens the brain reports, in and out together and with its thinking, and never more than was set aside. The service keeps the number of tokens. It never keeps what was asked or answered.

Words that were already sent are always paid, whatever breaks afterwards, the same as [sound](./money.md). The brain says only in its last line how many tokens it used. When that line never comes, the service counts by itself, four bytes for a token, the way it measures a question: the question and the words that were sent. What the brain thought in secret is not counted then. The listener is not told that such an answer is whole. So nobody gets answers for nothing by breaking their end on purpose. An answer without any word costs nothing, also when a stop sign of the caller cut it before its first word. Then it is [dropped work](./money.md#work-that-is-dropped-costs-little-and-a-pause-is-short), and what it cost us is counted there: the tokens that the brain reports or, when it reports none, the question and what is around it. When the brain itself failed, nothing is counted against anybody.

A listener may leave in the middle. Somebody who leaves before the first word pays nothing, the work stops at once, and it is dropped work, too. A call does that all the time with its drafts. When somebody leaves later, the service listens to the brain for at most 20 more seconds, because the computers of Cloudflare drop unfinished work about 30 seconds after a listener left. An answer that ends in that time costs what the brain counted, the same as for somebody who stayed. An answer that takes longer is stopped, and the words that were sent are paid. A program that asked for the whole answer at once gets it only when all of it is there, so leaving before that costs nothing.

```quint
type ThoughtEnd = NoWords | WordsBrokeOff | WholeAnswer

pure val countedValues = Set(-1, 0, 1, 1056, 1057)
pure val setAsideValues = Set(0, 1, 1056)

pure def thinkingIsOpen(speakingIsOpen: bool, brainIsSetUp: bool): bool =
  speakingIsOpen and brainIsSetUp

pure val heardTokensValues = Set(0, 1, 1056, 1057)
pure val sentBytesValues = Set(0, 1, 38, 3200)

pure def tokensHeard(questionBytes: int, sentBytes: int): int =
  if (sentBytes <= 0) 0 else (questionBytes + sentBytes) / bytesPerToken

pure def tokensCharged(end: ThoughtEnd, listenerStayed: bool, counted: int, heardTokens: int, setAside: int): int = {
  val due = if (end == WholeAnswer and counted > 0) counted else heardTokens
  if (due > setAside) setAside else due
}

pure def lawWordsThatWereSentAreAlwaysPaid(
  end: ThoughtEnd,
  listenerStayed: bool,
  counted: int,
  questionBytes: int,
  sentBytes: int,
  setAside: int
): bool =
  (sentBytes > 0 and questionBytes >= bytesPerToken and setAside > 0) implies
    tokensCharged(end, listenerStayed, counted, tokensHeard(questionBytes, sentBytes), setAside) > 0

pure def tokensLost(wasAsked: bool, counted: int, questionBytes: int, setAside: int): int = {
  val cost = if (not(wasAsked)) 0 else if (counted > 0) counted else questionBytes / bytesPerToken + frameTokens
  if (cost > setAside) setAside else cost
}

pure def lawAQuestionThatWasNeverAskedCostsNothing(counted: int, questionBytes: int, setAside: int): bool =
  setAside >= 0 implies tokensLost(false, counted, questionBytes, setAside) == 0

pure def lawNoMoreIsLostThanWasSetAside(wasAsked: bool, counted: int, questionBytes: int, setAside: int): bool =
  (setAside >= 0 and questionBytes >= 0) implies (
    tokensLost(wasAsked, counted, questionBytes, setAside) >= 0 and
    tokensLost(wasAsked, counted, questionBytes, setAside) <= setAside
  )

pure def lawNobodyThinksWhileSpeakingIsClosed(brainIsSetUp: bool): bool =
  not(thinkingIsOpen(false, brainIsSetUp))

pure def lawAnswersWithoutAWordCostNothing(
  end: ThoughtEnd,
  listenerStayed: bool,
  counted: int,
  questionBytes: int,
  setAside: int
): bool =
  (setAside >= 0 and (end != WholeAnswer or counted <= 0)) implies
    tokensCharged(end, listenerStayed, counted, tokensHeard(questionBytes, 0), setAside) == 0

pure def lawNoMoreIsChargedThanWasSetAside(
  end: ThoughtEnd,
  listenerStayed: bool,
  counted: int,
  heardTokens: int,
  setAside: int
): bool =
  (setAside >= 0 and heardTokens >= 0) implies (
    tokensCharged(end, listenerStayed, counted, heardTokens, setAside) >= 0 and
    tokensCharged(end, listenerStayed, counted, heardTokens, setAside) <= setAside
  )

pure def lawLeavingAnAnswerChangesNoCharge(end: ThoughtEnd, counted: int, heardTokens: int, setAside: int): bool =
  tokensCharged(end, true, counted, heardTokens, setAside) == tokensCharged(end, false, counted, heardTokens, setAside)

pure val secondsUntilWorkIsDropped = 30

pure def secondsAfterLeaving(hadWords: bool): int =
  if (hadWords) 20 else 0

pure def lawWorkIsSettledBeforeItIsDropped(hadWords: bool): bool =
  secondsAfterLeaving(hadWords) < secondsUntilWorkIsDropped and
  secondsAfterLeaving(false) == 0
```

### When only the owner can bring the brain back, a call ends with a goodbye and the owner is told at once

Most trouble passes: the company behind the brain is busy or breaks off, and the next question gets an answer. Four answers do not pass by themselves. Our account there is empty (402), our key is no longer taken (401 or 403), or the model is gone (404). Then asking again is useless, so the service says that thinking is closed. A program that makes a call takes that as a refusal and says goodbye at once. It never says that money is missing, because the money of the person is not what is missing. Nothing is charged.

The owner finds a note under "Needs you" from the first such answer on, and does not have to wait until many jobs have failed. The note says what to do and names no customer. It goes away by itself with the next answer that works.

```quint
type BrainTrouble = Passing | OnlyTheOwnerCanHelp

pure val brainStatusValues = Set(0, 400, 401, 402, 403, 404, 408, 413, 422, 429, 500, 503)

pure def brainTrouble(brainStatus: int): BrainTrouble =
  if (brainStatus == 401 or brainStatus == 402 or brainStatus == 403 or brainStatus == 404) OnlyTheOwnerCanHelp
  else Passing

pure def lawAnEmptyAccountIsNeverTakenForAPassingTrouble(setAside: int): bool =
  brainTrouble(402) == OnlyTheOwnerCanHelp and
  (setAside >= 0 implies tokensCharged(NoWords, true, 0, tokensHeard(mostQuestionTokens, 0), setAside) == 0)

pure def lawABusyOrBrokenBrainMayBeAskedAgain(brainStatus: int): bool =
  (brainStatus == 429 or brainStatus >= 500) implies brainTrouble(brainStatus) == Passing
```
