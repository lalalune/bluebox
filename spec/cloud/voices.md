# Copied Voices

A few ready voices speak for everybody from the first day. Who wants to sound like themselves copies their own voice once, and after that it says what they type. The copy is made and spoken by one voice service, which the owner picks: Cartesia, or a server that Bluebox runs itself. Hosted Bluebox speaks with nothing else than these ready voices and the voices that people copied from themselves.

## Story: Speak with my own copied voice

> As a customer, I want to copy my own voice by reading a sentence out loud, use it alone and remove it for good, so that nobody can copy me without asking and nobody else can speak as me.

### A voice is copied only after the person reads a fresh sentence out loud and agrees

The service makes a sentence with three random plain words in it, for example: "My name is my own, this is my voice, and I agree that Bluebox makes a copy of it. My words are apple, lemon, rocket." Five more random words stand in the text below it, one every few seconds. It lives 15 minutes, makes at most one voice, and ends as soon as the same account asks for another one. Only a copy that was already begun is still finished. An account can ask for 50 sentences a day. The person makes one recording of 8 to 90 seconds: first the sentence, then the text below it on the page. They also say that they are 18 or older and that it is their own voice.

The service listens to the recording first and compares the words. The comparison is forgiving, because many people speak with an accent: a word counts when it sounds like the right one, when it is written with one other letter, and when it is written in one piece or in two. So "my works are", "my birds or" and "blue box" are fine. The three random words count most, because only they are fresh. When all three are clear, 40 of every 100 words of the sentence are enough. When one of them is unclear, it takes 70. The three random words must follow right after it, in their order, with at most one more word of our list near them. Small words like "and" or "um" between them do not count.

One of the three may be unclear, because machines that listen make mistakes too. Then the other two must be right, no other word of our list may be near, at least eight words of the text on the page must follow, and only the last reading of the sentence counts. A clear but different word of our list is a wrong word and never an unclear one.

Of the five random words in the text on the page at least three must be heard, each in its place. So an old recording with a few new words at its end is refused, and nobody has to say all eight without a fault.

Our list has 240 common words. None of them is a title or a number, no two of them sound the same, and none of them stands in the text on the page by itself. An old recording fits a fresh sentence only by luck. With three clear words it fits 1 of 13,651,680 sentences. If somebody prepared it so that every word is a bit unclear, the worst one that we found fits 16 of 57,360. Three of the five words on the page must fit by luck, too, so an old recording fits less than one in a million sentences. An account that asks for all its 50 sentences every day would wait more than a thousand years for that.

When the sentence was not heard, or the voice service did not answer, no voice is made and the same sentence can be read again while it lives. A recording that nobody checked, because a service was down or full, does not count to the day. The answer says kindly what was really missing: the sentence, when the three words were good enough, and otherwise which of the three were not heard. When it did not work twice on one day, it also says that a ready voice can speak right now, so nobody with a strong accent stands before a closed door. The service keeps the sentence, the time and the name of the copy at the voice service. It never keeps the recording in its database.

This check has limits. It cannot prove that sounds without words belong to that person, or that a living person speaks and not a machine that already has the voice. The person's own word and the terms cover the rest.

```quint
type CopyStatus = VoiceLive | VoiceRemoved | VoiceGone

type ReadSentence = {
  account: str,
  expiresAt: int,
  used: bool
}

type CopiedVoice = {
  account: str,
  sentenceId: str,
  createdAt: int,
  status: CopyStatus
}

type Voices = {
  clock: int,
  sentenceIds: Set[str],
  sentences: str -> ReadSentence,
  newest: str -> str,
  voiceIds: Set[str],
  voices: str -> CopiedVoice,
  lost: Set[str]
}

pure val sentenceSeconds = 900
pure val shortestClipMillis = 8000
pure val longestClipMillis = 90000
pure val usedClipMillis = 40000
pure val wordsHeardOfHundred = 40
pure val wordsHeardWithAnUnclearOne = 70
pure val missesBeforeAnOffer = 2
pure val mostListWordsNearby = 1
pure val leastShownWords = 8
pure val wordsInList = 240
pure val waysAPreparedRecordingFits = 16
pure val waysThreePageWordsFit = 10
pure val sentencesADay = 50

pure val initial: Voices = {
  clock: 1,
  sentenceIds: Set(),
  sentences: Map(),
  newest: Map(),
  voiceIds: Set(),
  voices: Map(),
  lost: Set()
}

pure val noSentence: ReadSentence = { account: "", expiresAt: 0, used: true }
pure val noVoice: CopiedVoice = { account: "", sentenceId: "", createdAt: 0, status: VoiceGone }

pure val sentenceIdValues = Set("sentence-1", "sentence-2")
pure val voiceIdValues = Set("voice-1", "voice-2")
pure val accountValues = Set("ann", "ben")
pure val allowedValues = Set(1, 3)
pure val nextClockValues = Set(1, 2, 900, 901, 604801, 2593000)
pure val clipMillisValues = Set(0, 7999, 8000, 90000, 90001)
pure val heardWordsValues = Set(0, 9, 10, 17, 18, 25)
pure val allWordsValues = Set(0, 25)
pure val rightWordsValues = Set(0, 1, 2, 3)
pure val unclearWordsValues = Set(0, 1, 2)
pure val listWordsNearbyValues = Set(0, 1, 2)
pure val shownWordsValues = Set(0, 7, 8, 60)
pure val pageWords = 5
pure val leastPageWordsHeard = 3
pure val pageWordsHeardValues = Set(0, 2, 3, 5)
pure val leadWordsValues = Set(0, 10, 13, 14, 22)
pure val sentencesValues = Set(1, 50, 10000)
pure val replacedIdValues = Set("", "voice-1", "voice-2")

pure def sentenceOf(s: Voices, sentenceId: str): ReadSentence = s.sentences.getOr(sentenceId, noSentence)
pure def voiceOf(s: Voices, voiceId: str): CopiedVoice = s.voices.getOr(voiceId, noVoice)

pure def isLive(s: Voices, voiceId: str): bool =
  s.voiceIds.contains(voiceId) and voiceOf(s, voiceId).status == VoiceLive

pure def liveVoices(s: Voices, account: str): int =
  s.voiceIds.filter(id => isLive(s, id) and voiceOf(s, id).account == account).size()

pure def clipFits(clipMillis: int): bool =
  clipMillis >= shortestClipMillis and clipMillis <= longestClipMillis

pure def randomWordsHeard(rightWords: int, unclearWords: int, listWordsNearby: int, shownWords: int): bool =
  (rightWords == 3 and listWordsNearby <= mostListWordsNearby) or
  (rightWords == 2 and unclearWords == 1 and listWordsNearby == 0 and shownWords >= leastShownWords)

pure def sentenceHeard(randomWords: bool, unclearWords: int, heardWords: int, allWords: int): bool =
  randomWords and
  allWords > 0 and
  heardWords * 100 >= allWords * (if (unclearWords > 0) wordsHeardWithAnUnclearOne else wordsHeardOfHundred)

pure def offersAReadyVoice(misses: int): bool = misses >= missesBeforeAnOffer

pure def enoughFreshWords(pageWordsHeard: int): bool = pageWordsHeard >= leastPageWordsHeard

pure def lawNewWordsAtTheEndOfAnOldRecordingAreNotEnough(pageWordsHeard: int): bool =
  pageWordsHeard < 3 implies not(enoughFreshWords(pageWordsHeard))

pure def isReadAgain(leadWords: int, allWords: int): bool = leadWords * 100 >= allWords * 60

pure def lawTheRandomWordsAreAlwaysNeeded(unclearWords: int, heardWords: int, allWords: int): bool =
  not(sentenceHeard(false, unclearWords, heardWords, allWords))

pure def lawAnUnclearWordNeedsMoreOfTheSentence(heardWords: int, allWords: int): bool =
  (heardWords >= 0 and sentenceHeard(true, 1, heardWords, allWords)) implies
    sentenceHeard(true, 0, heardWords, allWords)

pure def lawTwoOfTheThreeWordsAreAlwaysNeeded(
  rightWords: int,
  unclearWords: int,
  listWordsNearby: int,
  shownWords: int
): bool =
  rightWords < 2 implies not(randomWordsHeard(rightWords, unclearWords, listWordsNearby, shownWords))

pure def lawAWrongWordIsNotAnUnclearOne(rightWords: int, listWordsNearby: int, shownWords: int): bool =
  rightWords < 3 implies not(randomWordsHeard(rightWords, 0, listWordsNearby, shownWords))

pure def lawAnUnclearWordNeedsTheTextOnThePage(unclearWords: int, listWordsNearby: int, shownWords: int): bool =
  shownWords < 8 implies not(randomWordsHeard(2, unclearWords, listWordsNearby, shownWords))

pure def lawAListOfWordsIsNoSentence(
  rightWords: int,
  unclearWords: int,
  listWordsNearby: int,
  shownWords: int
): bool =
  listWordsNearby > 1 implies not(randomWordsHeard(rightWords, unclearWords, listWordsNearby, shownWords))

pure def lawAnOldRecordingFitsLessThanOneInAMillion(sentences: int): bool =
  sentences > 0 implies
    sentences * waysAPreparedRecordingFits * waysThreePageWordsFit * 1000000 <
      sentences * wordsInList * (wordsInList - 1) * wordsInList * wordsInList * wordsInList

pure def lawADayOfFreshSentencesDoesNotHelp(sentences: int): bool =
  sentences <= sentencesADay implies
    sentences * waysAPreparedRecordingFits * waysThreePageWordsFit * 365 * 1000 <
      wordsInList * (wordsInList - 1) * wordsInList * wordsInList * wordsInList

pure def canAskSentence(s: Voices, sentenceId: str, account: str): bool =
  sentenceId != "" and account != "" and not(s.sentenceIds.contains(sentenceId))

pure def askSentence(s: Voices, sentenceId: str, account: str): Voices =
  {
    ...s,
    sentenceIds: s.sentenceIds.union(Set(sentenceId)),
    sentences: s.sentences.put(sentenceId, {
      account: account,
      expiresAt: s.clock + sentenceSeconds,
      used: false
    }),
    newest: s.newest.put(account, sentenceId)
  }

pure def takesThePlaceOf(s: Voices, replacedId: str, account: str): bool =
  isLive(s, replacedId) and voiceOf(s, replacedId).account == account

pure def canCopyVoice(
  s: Voices,
  voiceId: str,
  sentenceId: str,
  account: str,
  allowed: int,
  heard: bool,
  agreed: bool,
  replacedId: str
): bool = {
  val sentence = sentenceOf(s, sentenceId)
  voiceId != "" and
  not(s.voiceIds.contains(voiceId)) and
  not(s.lost.contains(voiceId)) and
  s.sentenceIds.contains(sentenceId) and
  sentence.account == account and
  not(sentence.used) and
  sentence.expiresAt > s.clock and
  s.newest.getOr(account, "") == sentenceId and
  heard and
  agreed and
  (takesThePlaceOf(s, replacedId, account) or liveVoices(s, account) < allowed)
}

pure def copyVoice(
  s: Voices,
  voiceId: str,
  sentenceId: str,
  account: str,
  allowed: int,
  heard: bool,
  agreed: bool,
  replacedId: str
): Voices = {
  val others =
    if (takesThePlaceOf(s, replacedId, account))
      s.voices.put(replacedId, { ...voiceOf(s, replacedId), status: VoiceRemoved })
    else s.voices
  {
    ...s,
    sentences: s.sentences.put(sentenceId, { ...sentenceOf(s, sentenceId), used: true }),
    voiceIds: s.voiceIds.union(Set(voiceId)),
    voices: others.put(voiceId, {
      account: account,
      sentenceId: sentenceId,
      createdAt: s.clock,
      status: VoiceLive
    })
  }
}

pure def canAdvanceClock(s: Voices, nextClock: int): bool = nextClock > s.clock
pure def advanceClock(s: Voices, nextClock: int): Voices = { ...s, clock: nextClock }

pure def alwaysEveryVoiceHasItsOwnReadSentence(s: Voices): bool =
  s.voiceIds.forall(id =>
    id != "" and
    s.sentenceIds.contains(voiceOf(s, id).sentenceId) and
    sentenceOf(s, voiceOf(s, id).sentenceId).used and
    sentenceOf(s, voiceOf(s, id).sentenceId).account == voiceOf(s, id).account
  ) and
  s.voiceIds.forall(id =>
    s.voiceIds.forall(other => voiceOf(s, id).sentenceId == voiceOf(s, other).sentenceId implies id == other)
  )

pure def stepAUsedSentenceStaysUsed(before: Voices, after: Voices): bool =
  before.sentenceIds.forall(id =>
    after.sentenceIds.contains(id) and
    sentenceOf(after, id).account == sentenceOf(before, id).account and
    (sentenceOf(before, id).used implies sentenceOf(after, id).used)
  )

pure def stepAVoiceStartsOnlyWithAFreshSentence(before: Voices, via: str, after: Voices): bool =
  after.voiceIds.forall(id =>
    before.voiceIds.contains(id) or (
      via == "copyVoice" and
      not(sentenceOf(before, voiceOf(after, id).sentenceId).used) and
      sentenceOf(before, voiceOf(after, id).sentenceId).expiresAt > before.clock and
      before.newest.getOr(voiceOf(after, id).account, "") == voiceOf(after, id).sentenceId
    )
  )

pure def sometimesASentenceRunsOut(s: Voices): bool =
  s.sentenceIds.exists(id => not(sentenceOf(s, id).used) and sentenceOf(s, id).expiresAt <= s.clock)

pure def sometimesAPersonHasTwoVoices(s: Voices): bool = liveVoices(s, "ann") == 2

pure val eval_witness_sometimesASentenceRunsOut = (
  ("askSentence", "sentence-1", "ann"),
  ("advanceClock", 901)
)

pure val eval_witness_sometimesAPersonHasTwoVoices = (
  ("askSentence", "sentence-1", "ann"),
  ("copyVoice", "voice-1", "sentence-1", "ann", 1, true, true, ""),
  ("askSentence", "sentence-2", "ann"),
  ("copyVoice", "voice-2", "sentence-2", "ann", 3, true, true, "")
)
```

### Only the part that was really read is copied

Every recording is mixed down to one channel before anybody hears it, so nothing can hide in a second channel, and the service that listens and the service that copies get the same sound. Only its first 40 seconds are used. The listening service gives back every word with the time at which it was said. With these times the service cuts out the one part in which the sentence and the text on the page were really read, and only this part goes to the voice service. Talk, music and noise before the sentence and after the last read word are cut away. That refuses nobody: who begins with "okay, one moment" is still copied.

The part ends as soon as more than three other words stand in a row, or more than three seconds pass without a read word. Other words can take at most 30 of every 100 parts of its time. At least five seconds must be left, and they must be loud enough. Otherwise no voice is made. When the first listening service gives words without times, a second one is asked, and without any times nothing is copied.

Some things stay impossible to prove. The times are as good as the machine that listens, so a bit of another sound, mostly less than a second, can stay at both ends. Up to three other words in a row, and sounds without words between two read words, can belong to somebody else. The part belongs mostly to the person who read, and never only to them for certain.

```quint
pure val mostStrangeWords = 3
pure val longestGapMillis = 3000
pure val strangeTimeOfHundred = 30
pure val leastReadMillis = 5000

pure val strangeWordsValues = Set(0, 1, 3, 4, 26)
pure val gapMillisValues = Set(0, 500, 3000, 3001)
pure val strangeMillisValues = Set(0, 3000, 3001, 9000)
pure val partMillisValues = Set(0, 4999, 5000, 10000, 30000)

pure def goesOn(strangeWords: int, gapMillis: int): bool =
  strangeWords <= mostStrangeWords and gapMillis <= longestGapMillis

pure def isMostlyRead(strangeMillis: int, partMillis: int): bool =
  strangeMillis * 100 <= partMillis * strangeTimeOfHundred

pure def readLongEnough(partMillis: int): bool = partMillis >= leastReadMillis

pure def lawOtherTalkEndsThePart(strangeWords: int, gapMillis: int): bool =
  (strangeWords > 3 or gapMillis > 3000) implies not(goesOn(strangeWords, gapMillis))

pure def lawThePartIsNeverMostlyOtherTalk(strangeMillis: int, partMillis: int): bool =
  (partMillis > 0 and strangeMillis * 2 >= partMillis) implies not(isMostlyRead(strangeMillis, partMillis))

pure def lawAFewWordsMakeNoVoice(partMillis: int): bool =
  partMillis < 5000 implies not(readLongEnough(partMillis))
```

### The whole part has to sound like the person who says the fresh words

Somebody could take an old recording of another person and say only the fresh words himself. So the service compares the sound. It measures how high the voice is and how its sound is spread from low to high, once for all fresh words together and once for each stretch of the text between them. A stretch that sounds like somebody else is cut out with everything behind it, and only the longest rest in one piece is copied. All of its text together is compared once more, with tighter limits. When less than five seconds are left, no voice is made, and the answer says that parts of the recording sound like another person.

The limits are wide, so that nobody is refused for how they stress a word. We measured them with 18 computer voices on December 31, 2026: none of 54 honest readings was refused, and 281 of 306 recordings that were put together from two voices were. Nobody has measured them with many real people yet. Two people with nearly the same voice, or somebody who imitates the other one, can still pass. So this makes the trick hard and never proves who speaks. No measurement is kept.

```quint
pure val mostPitchApart = 400
pure val mostSoundApart = 300
pure val mostPitchApartInAStretch = 500
pure val mostSoundApartInAStretch = 400

pure val pitchApartValues = Set(0, 200, 400, 401, 1200)
pure val soundApartValues = Set(0, 150, 300, 301, 900)
pure val pitchLimitValues = Set(400, 500)
pure val soundLimitValues = Set(300, 400)

pure def isSameSpeaker(pitchApart: int, soundApart: int, pitchLimit: int, soundLimit: int): bool =
  pitchApart * soundLimit * (pitchApart * soundLimit) + soundApart * pitchLimit * (soundApart * pitchLimit) <=
    pitchLimit * soundLimit * (pitchLimit * soundLimit)

pure def lawTheSameSoundIsTheSameSpeaker(pitchLimit: int, soundLimit: int): bool =
  isSameSpeaker(0, 0, pitchLimit, soundLimit)

pure def lawAMuchHigherVoiceIsSomebodyElse(soundApart: int): bool =
  not(isSameSpeaker(mostPitchApart + 1, soundApart, mostPitchApart, mostSoundApart))
```

### A new recording takes the place of the old voice in one step

"Record again" sends the new recording with the name of the voice that it replaces. The old voice works until the new one is there, and then both change in the same moment. When the sentence is not heard, a limit is reached or the voice service fails, the old voice stays as it was. Such an exchange needs no free place, so it also works before paying and after a change to a smaller plan. The old copy is then removed like every other one.

```quint
pure def stepTheOldVoiceGoesOnlyWhenTheNewOneIsThere(before: Voices, via: str, after: Voices): bool =
  (via == "copyVoice" and before.voiceIds.exists(id => isLive(before, id) and not(isLive(after, id)))) implies
    after.voiceIds.exists(id => not(before.voiceIds.contains(id)) and isLive(after, id))

pure def sometimesANewVoiceTookThePlace(s: Voices): bool =
  s.voiceIds.exists(id => voiceOf(s, id).status == VoiceRemoved) and liveVoices(s, "ann") == 1

pure val eval_witness_sometimesANewVoiceTookThePlace = (
  ("askSentence", "sentence-1", "ann"),
  ("copyVoice", "voice-1", "sentence-1", "ann", 1, true, true, ""),
  ("askSentence", "sentence-2", "ann"),
  ("copyVoice", "voice-2", "sentence-2", "ann", 1, true, true, "voice-1")
)
```

### A copy whose answer got lost is found again and deleted

The service writes down every copy before it asks the voice service for it. When the voice is saved, this note goes away in the same step. When no answer comes, or the service itself stops halfway, the note stays. No voice is made then, no old voice is touched and the sentence is not used up. Ten minutes later the service starts to look for the copy at the voice service and deletes it. It looks again every few minutes until an hour has passed, because a slow copy may arrive late, and forgets the note only when the voice service has said that nothing is left. Our own server makes a copy under the name that the service chose before, so it can always be deleted by that name. Cartesia chooses its own names, so there the service searches for the note that it sent with the copy.

```quint
pure def canLoseCopy(
  s: Voices,
  voiceId: str,
  sentenceId: str,
  account: str,
  allowed: int,
  heard: bool,
  agreed: bool,
  replacedId: str
): bool = canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)

pure def loseCopy(
  s: Voices,
  voiceId: str,
  sentenceId: str,
  account: str,
  allowed: int,
  heard: bool,
  agreed: bool,
  replacedId: str
): Voices = { ...s, lost: s.lost.union(Set(voiceId)) }

pure def canForgetLostCopy(s: Voices, voiceId: str): bool = s.lost.contains(voiceId)
pure def forgetLostCopy(s: Voices, voiceId: str): Voices = { ...s, lost: s.lost.exclude(Set(voiceId)) }

pure def alwaysALostCopyIsNoVoice(s: Voices): bool =
  s.lost.forall(id => not(s.voiceIds.contains(id)))

pure def stepALostCopyIsKeptInMindUntilItIsGone(before: Voices, via: str, after: Voices): bool =
  before.lost.forall(id => after.lost.contains(id) or via == "forgetLostCopy")

pure def stepALostCopyChangesNoVoice(before: Voices, via: str, after: Voices): bool =
  via == "loseCopy" implies (
    after.voiceIds.subseteq(before.voiceIds) and
    before.voiceIds.forall(id => after.voiceIds.contains(id) and voiceOf(after, id) == voiceOf(before, id)) and
    before.sentenceIds.forall(id => sentenceOf(after, id) == sentenceOf(before, id))
  )

pure def sometimesACopyIsLost(s: Voices): bool = s.lost.size() > 0

pure val eval_witness_sometimesACopyIsLost = (
  ("askSentence", "sentence-1", "ann"),
  ("loseCopy", "voice-1", "sentence-1", "ann", 1, true, true, "")
)
```

### A copied voice belongs to one account, and a removed voice never comes back

Only the account that made a voice sees it, speaks with it or removes it. A voice of somebody else gets exactly the same answer as a voice that does not exist. Removing a voice works at once and is final. The service first marks it as removed, then deletes the copy at the voice service, and tries again every few minutes until the voice service says that it is gone. A copy is asked for only at the voice service that made it, so another service can never say that it is gone. Deleting the account removes all its voices in the same way.

```quint
pure def maySpeakWith(s: Voices, voiceId: str, account: str): bool =
  isLive(s, voiceId) and voiceOf(s, voiceId).account == account

pure def canRemoveVoice(s: Voices, voiceId: str, account: str): bool = maySpeakWith(s, voiceId, account)

pure def removeVoice(s: Voices, voiceId: str, account: str): Voices =
  { ...s, voices: s.voices.put(voiceId, { ...voiceOf(s, voiceId), status: VoiceRemoved }) }

pure def canConfirmGone(s: Voices, voiceId: str): bool =
  s.voiceIds.contains(voiceId) and voiceOf(s, voiceId).status == VoiceRemoved

pure def confirmGone(s: Voices, voiceId: str): Voices =
  { ...s, voices: s.voices.put(voiceId, { ...voiceOf(s, voiceId), status: VoiceGone }) }

pure def stepAVoiceNeverChangesHandsOrComesBack(before: Voices, after: Voices): bool =
  before.voiceIds.forall(id =>
    after.voiceIds.contains(id) and
    voiceOf(after, id).account == voiceOf(before, id).account and
    voiceOf(after, id).sentenceId == voiceOf(before, id).sentenceId and
    voiceOf(after, id).createdAt == voiceOf(before, id).createdAt and
    (voiceOf(before, id).status != VoiceLive implies voiceOf(after, id).status != VoiceLive) and
    (voiceOf(before, id).status == VoiceGone implies voiceOf(after, id).status == VoiceGone)
  )

pure def stepAVoiceIsGoneOnlyAfterItWasRemoved(before: Voices, after: Voices): bool =
  before.voiceIds.forall(id =>
    voiceOf(before, id).status == VoiceLive implies voiceOf(after, id).status != VoiceGone
  )

pure def sometimesARemovedVoiceIsGone(s: Voices): bool =
  s.voiceIds.exists(id => voiceOf(s, id).status == VoiceGone)

pure val eval_witness_sometimesARemovedVoiceIsGone = (
  ("askSentence", "sentence-1", "ann"),
  ("copyVoice", "voice-1", "sentence-1", "ann", 1, true, true, ""),
  ("removeVoice", "voice-1", "ann"),
  ("confirmGone", "voice-1")
)
```

### The owner can delete the voices of an account that is on hold

Somebody may write that an account speaks with a voice that is not its own. The owner puts the account on hold first, and that stops its work at once. Then the owner can delete all its voices with one more press, in the same final way as the person could. A voice of an account that is not on hold cannot be deleted by the owner. While the account is on hold it can make no new voice.

```quint
pure def mayOwnerDelete(isHeld: bool): bool = isHeld

pure def canDeleteForOwner(s: Voices, voiceId: str, isHeld: bool): bool =
  mayOwnerDelete(isHeld) and isLive(s, voiceId)

pure def deleteForOwner(s: Voices, voiceId: str, isHeld: bool): Voices =
  { ...s, voices: s.voices.put(voiceId, { ...voiceOf(s, voiceId), status: VoiceRemoved }) }

pure def lawTheOwnerTouchesNoVoiceOfAnAccountThatIsNotOnHold(s: Voices, voiceId: str): bool =
  not(canDeleteForOwner(s, voiceId, false))
```

### Before paying a person has one voice and one fixed sentence, and a plan with money opens the rest

Before paying, the own voice can say only this: "Hi, it's me. I never said this out loud. I just typed it." It costs the person nothing. Typing, saving a sound and using a key need an open plan that includes a voice, and money in the wallet. Only the one [free call](./free.md) needs neither, and it speaks with a ready voice. An open plan says how many voices fit. Without one, one voice fits. Voices that no longer fit after a change of plan stay, and no new one can be added. A `Link` plan includes no voice, so it opens no typing.

Copying and speaking are open while the owner has speaking switched on and nothing is stopped. An account can make 3 copies, send 10 recordings to be checked and play the fixed sentence 10 times a day. All accounts together can make 300 copies a day.

```quint
pure val copiesADay = 3
pure val checksADay = 10
pure val previewsADay = 10
pure val houseCopiesADay = 300

pure val includedValues = Set(0, 1, 3, 10)
pure val moneyLeftValues = Set(-1, 0, 100)

pure def voicesAllowed(hasOpenPlan: bool, included: int): int =
  if (hasOpenPlan and included > 1) included else 1

pure def voicesAreOpen(stopped: bool, speakingOpen: bool): bool = not(stopped) and speakingOpen

pure def maySpeakAnything(hasOpenPlan: bool, included: int, moneyLeft: int): bool =
  hasOpenPlan and included > 0 and moneyLeft > 0

pure def maySay(isFixedSentence: bool, hasOpenPlan: bool, included: int, moneyLeft: int): bool =
  isFixedSentence or maySpeakAnything(hasOpenPlan, included, moneyLeft)

pure def lawBeforePayingOneVoiceFits(included: int): bool =
  voicesAllowed(false, included) == 1

pure def lawNobodyTypesWithoutAPlan(included: int, moneyLeft: int): bool =
  not(maySay(false, false, included, moneyLeft))

pure def lawNobodyTypesWithoutMoney(hasOpenPlan: bool, included: int, moneyLeft: int): bool =
  moneyLeft <= 0 implies not(maySay(false, hasOpenPlan, included, moneyLeft))

pure def lawAStoppedServiceCopiesNothing(speakingOpen: bool): bool =
  not(voicesAreOpen(true, speakingOpen))
```

### Ready voices speak from the first day, without any copy

Nobody has to copy a voice before the first call. A short list of ready voices is there for everybody: women and men, American and British. They are public voices of the voice service. So nobody reads a sentence for them, they belong to no account, they take none of the places of a plan, and nobody can rename, replace or remove them. An open plan that includes a voice, and money in the wallet, open them for calls and for typing, exactly like an own voice and for the same price. Without a plan they also speak in the one [free call](./free.md), and an own voice does not. Before that, a signed-in person can play one fixed sentence with each of them, in which the voice says that it is an AI. Each of these samples is made once. The service keeps it and plays the same sound to everybody after that, so it costs nothing and does not count to the 10 times a day.

The answer that lists the own voices lists the ready ones too, with a name and one line about each, and says which voice speaks when nobody picked one. That is the newest own voice, and without one the first ready voice. So a new account speaks at once.

Every ready voice stands in one table, with the name that it has at each voice service. The names at Cartesia are from its public documentation, and the table says for each one on which day it was heard with a real key. A voice service that lacks a voice does not offer it: our own server has only copied voices, so it offers no ready ones.

```quint
type Speaker = TheNewestOwnVoice | TheFirstReadyVoice | NobodySpeaks

pure val readyVoiceIds = ["ready_skylar", "ready_daniel", "ready_jacqueline", "ready_gemma", "ready_archie"]

pure val ownVoicesValues = Set(0, 1, 10)
pure val readyVoicesValues = Set(0, 5)

pure def mayUseVoice(isReady: bool, isOwn: bool, hasOpenPlan: bool, included: int, moneyLeft: int, inFreeCall: bool): bool =
  (isReady and inFreeCall) or ((isReady or isOwn) and maySpeakAnything(hasOpenPlan, included, moneyLeft))

pure def whoSpeaksUnasked(ownVoices: int, readyVoices: int): Speaker =
  if (ownVoices > 0) TheNewestOwnVoice
  else if (readyVoices > 0) TheFirstReadyVoice
  else NobodySpeaks

pure def lawNobodyHasToCopyAVoiceFirst(included: int, moneyLeft: int): bool =
  (included > 0 and moneyLeft > 0) implies mayUseVoice(true, false, true, included, moneyLeft, false)

pure def lawAReadyVoiceNeedsAPlanAndMoneyToo(hasOpenPlan: bool, included: int, moneyLeft: int): bool =
  (not(hasOpenPlan) or included <= 0 or moneyLeft <= 0) implies
    not(mayUseVoice(true, false, hasOpenPlan, included, moneyLeft, false))

pure def lawAnOwnVoiceNeverSpeaksInAFreeCall(included: int, moneyLeft: int): bool =
  not(mayUseVoice(false, true, false, included, moneyLeft, true)) and
  mayUseVoice(true, false, false, included, moneyLeft, true)

pure def lawAnOwnVoiceSpeaksBeforeAReadyOne(ownVoices: int, readyVoices: int): bool =
  ownVoices > 0 implies whoSpeaksUnasked(ownVoices, readyVoices) == TheNewestOwnVoice

pure def lawSomebodySpeaksWhileThereIsAReadyVoice(ownVoices: int, readyVoices: int): bool =
  readyVoices > 0 implies whoSpeaksUnasked(ownVoices, readyVoices) != NobodySpeaks
```

### The ready voices are equally loud

The ready voices come from the voice service at very different loudness: the loudest was almost eight decibels above the softest when all five were heard with a real key on December 31, 2026. So the table says for each one how loud it is, in tenths of a decibel (LUFS), and the service makes it louder or softer by what is missing to one common level, on the way out. This holds for calls, for typing and for the samples, because all of them take the same way. The level is low enough that no voice is cut at its loudest moment. An own voice stays as it is.

```quint
pure val levelOfReadyVoices = -190
pure val loudnessValues = Set(-221, -191, -179, -170, -143)

pure def louderBy(loudness: int): int =
  levelOfReadyVoices - loudness

pure def lawAllReadyVoicesComeOutAtOneLevel(loudness: int): bool =
  loudness + louderBy(loudness) == levelOfReadyVoices
```

### A ready voice that is gone is replaced by the next one

A voice service can take a public voice away from one day to the next. Then the next ready voice says the same words at once, whether nobody had picked a voice or somebody had picked just this one. When nobody picked a voice and the copy of the newest own voice is gone, a ready voice speaks, too, so that nobody sits in a silent call. Only somebody who asked for one own voice by its name gets no other one instead, but an answer that says so.

A ready voice that is gone leaves the list, and nobody can pick it. The owner gets one note. The service looks every five minutes if the voice is back. Then it stands in the list again and the note goes away. When no voice is left, the answer says so.

```quint
type Picked = NobodyPicked | AReadyVoice | AnOwnVoice

pure val leftVoicesValues = Set(0, 1, 5)

pure def anotherMaySpeak(picked: Picked, leftVoices: int): bool = picked != AnOwnVoice and leftVoices > 0

pure def lawAnOwnVoiceIsNeverExchangedForAnother(leftVoices: int): bool =
  not(anotherMaySpeak(AnOwnVoice, leftVoices))

pure def lawOneReadyVoiceThatIsLeftIsEnough(leftVoices: int): bool =
  leftVoices > 0 implies (anotherMaySpeak(NobodyPicked, leftVoices) and anotherMaySpeak(AReadyVoice, leftVoices))
```

### A voice stays seven days without a plan and thirty days after the last paid day

A voice is kept for seven days after it was made, and until 30 days after the paid time of a plan ends. After that the service removes it by itself, in the same final way. So a person who only tried it leaves no copy behind, and a person whose card failed has a month to come back.

```quint
pure val trialKeptSeconds = 604800
pure val planKeptSeconds = 2592000

pure val paidUntilValues = Set(0, 1000)
pure val createdAtValues = Set(1, 1000)
pure val nowValues = Set(1, 604800, 604801, 2592999, 2593000)

pure def isKept(createdAt: int, paidUntil: int, now: int): bool =
  now < createdAt + trialKeptSeconds or (paidUntil > 0 and now < paidUntil + planKeptSeconds)

pure def lawAPaidVoiceIsKept(createdAt: int, paidUntil: int, now: int): bool =
  (paidUntil > 0 and now <= paidUntil) implies isKept(createdAt, paidUntil, now)

pure def lawAnUnpaidVoiceIsNotKeptAfterAWeek(createdAt: int, now: int): bool =
  now >= createdAt + trialKeptSeconds implies not(isKept(createdAt, 0, now))

pure def canExpireVoice(s: Voices, voiceId: str, paidUntil: int): bool =
  isLive(s, voiceId) and not(isKept(voiceOf(s, voiceId).createdAt, paidUntil, s.clock))

pure def expireVoice(s: Voices, voiceId: str, paidUntil: int): Voices =
  { ...s, voices: s.voices.put(voiceId, { ...voiceOf(s, voiceId), status: VoiceRemoved }) }

pure def stepNoVoiceEndsByItselfInTheFirstWeek(before: Voices, via: str, after: Voices): bool =
  via == "expireVoice" implies before.voiceIds.forall(id =>
    voiceOf(after, id).status != voiceOf(before, id).status implies
      before.clock >= voiceOf(before, id).createdAt + trialKeptSeconds
  )
```

### Only the person and their own Mac look after the voices, and no agent ever makes one

A voice is made, renamed and removed by the signed-in person on our pages, or by Bluebox on their own Mac. The service knows that Mac by the [key that it got with a short code](./access.md), which a person agreed to who had signed in within the last hour. A key that was copied from a page, for an agent or another program, can list the voices and speak with them, and nothing more. The key of a link and the key of an agent over a link open none of this, whatever was allowed to that agent. The list of voices says of each one whether it is a ready or an own one.

Everything else stays the same, whoever asks: the fresh sentence with its three words, the yes, the limits of a day, the places of the plan, one account for one voice and the final end of a removed voice. The Mac never says yes for the person. Before a recording leaves the Mac, the Mac's own window asks for a fingerprint or the password and says what that means: I am 18 or older, and this is my own voice. A page, an agent or a program over a link cannot answer that window. Without a yes nothing is sent. The recording itself is never written to the disk of the Mac.

This has a limit. The key lies in a file on the Mac that only this person can read. A program that runs as this person and takes the key from there gets around the window, but not around the sentence, the limits of a day and the one account. Removing the key ends that at once.

Which voice speaks for the person is [picked on the Mac](../core/home.md) and never known to the service.

```quint
type VoiceMaker = PersonOnOurPages | TheirOwnMac | CopiedKey | AgentOverALink

pure def mayLookAfterVoices(who: VoiceMaker): bool = who == PersonOnOurPages or who == TheirOwnMac

pure def mayMakeVoice(who: VoiceMaker, heard: bool, agreed: bool): bool =
  mayLookAfterVoices(who) and heard and agreed

pure def lawNoAgentEverMakesAVoice(heard: bool, agreed: bool): bool =
  not(mayMakeVoice(AgentOverALink, heard, agreed)) and not(mayMakeVoice(CopiedKey, heard, agreed))

pure def lawNobodyMakesAVoiceWithoutTheSentence(who: VoiceMaker, agreed: bool): bool =
  not(mayMakeVoice(who, false, agreed))

pure def lawNobodyMakesAVoiceWithoutTheYes(who: VoiceMaker, heard: bool): bool =
  not(mayMakeVoice(who, heard, false))
```
