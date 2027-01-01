# The Ears

The ears write down what the other side says. There are two ways to listen. A piece is one sentence that was already said, sent to `POST /v1/audio/transcriptions`. Live means that the sound goes in while the person is still speaking, over one open line at `GET /v1/audio/live`. Live is the better way for a call, because the ears then know by the meaning of the words when somebody has finished. Pieces are the spare for it, and the way for files.

## Story: Be heard right and at once

> As a customer, I want what people say on the phone to be written down right and at once, and never a word that nobody said, so that my call answers the right thing without a long wait.

### Whisper writes down the pieces, and makes up no words in silence

`Whisper` at Cloudflare listens to pieces. They are the spare for a call whose live ears are gone, and the way for files. `Whisper` makes up words such as "Thank you." in silence and in music, so it is asked twice at the same moment, once with a filter that looks for a voice. When the filter finds no voice, there are no words. A piece in which nobody spoke is a good answer, and nobody looks further for words in it.

The setting `cloudflare` is for tests only and never for customers, because `Nova` and `Flux` come from Deepgram and its terms do not clearly allow this use. With it `Nova` listens to a piece first. `Whisper` is asked when `Nova` fails, or when it has not answered after 1.2 seconds and 40 thousandths of a second more for each second of sound. After that the first of the two that answers counts. No other setting reaches them, and a name that is not known changes nothing.

```quint
type PieceEars = Nova | Whisper
type PieceEnd = WordsCame | NobodySpoke | EarsFailed

pure val pickedValues = Set("", "cartesia", "cloudflare", "whisper", "Cartesia", "another")
pure val heardSecondsValues = Set(0, 1, 2, 60, 300)
pure val slowestSpareMillis = 13200

pure def isOnlyForTests(picked: str): bool = picked == "cloudflare"

pure def firstEars(picked: str): PieceEars =
  if (isOnlyForTests(picked)) Nova else Whisper

pure def asksTheSpare(first: PieceEars, end: PieceEnd): bool =
  first == Nova and end == EarsFailed

pure def spareAfterMillis(heardSeconds: int): int = 1200 + 40 * heardSeconds

pure def lawCustomersAreHeardByWhisper(picked: str): bool =
  not(isOnlyForTests(picked)) implies firstEars(picked) == Whisper

pure def lawNobodyLooksForWordsInSilence(first: PieceEars): bool =
  not(asksTheSpare(first, NobodySpoke)) and not(asksTheSpare(first, WordsCame))

pure def lawTheSpareIsAskedSoon(heardSeconds: int): bool =
  (heardSeconds >= 0 and heardSeconds <= 300) implies (
    spareAfterMillis(heardSeconds) >= 1200 and
    spareAfterMillis(heardSeconds) <= slowestSpareMillis
  )
```

### Cartesia listens live, and without its key nobody does

The live ears are `Ink 2` at Cartesia. They listen when the key for Cartesia is there. Without it the service says that live listening is not open, and the program at home sends pieces. The setting `whisper` switches live listening off. With `cloudflare`, for tests only, `Flux` listens live and `Ink 2` never steps in.

A program can send the names that will come up, such as the person and the place, at most 100 names with 1,200 letters in all. They help the ears to write them right, from the next line on that is opened. They go to the ears only and are not kept.

```quint
type LiveEars = InkHears | FluxHears | NobodyHearsLive

pure def liveEars(picked: str, cartesiaIsReady: bool, cloudflareIsReady: bool): LiveEars =
  if (picked == "whisper") NobodyHearsLive
  else if (isOnlyForTests(picked)) (if (cloudflareIsReady) FluxHears else NobodyHearsLive)
  else if (cartesiaIsReady) InkHears
  else NobodyHearsLive

pure def lawAKeyForCartesiaIsEnough(cloudflareIsReady: bool): bool =
  liveEars("", true, cloudflareIsReady) == InkHears

pure def lawCustomersAreHeardLiveByCartesiaOnly(picked: str, cartesiaIsReady: bool, cloudflareIsReady: bool): bool =
  liveEars(picked, cartesiaIsReady, cloudflareIsReady) == FluxHears implies isOnlyForTests(picked)

pure def lawThePickedEarsAreNeverReplaced(cartesiaIsReady: bool, cloudflareIsReady: bool): bool =
  liveEars("cartesia", cartesiaIsReady, cloudflareIsReady) != FluxHears and
  liveEars("cloudflare", cartesiaIsReady, cloudflareIsReady) != InkHears

pure def lawNobodyListensWithoutBeingSetUp(picked: str): bool =
  liveEars(picked, false, false) == NobodyHearsLive
```

### Phone sound is doubled on its way to the live ears, because they answer sooner then

A phone line has 8,000 samples a second. `Ink 2` listens at 16,000 and needs about 0.17 seconds more for every other number, for the first sign of a voice, for the hint and for the end of a turn. So the service puts one sample between each two of phone sound before it sends it on. Nothing is lost by that, and other sound goes on as it came. The person pays for the seconds, not for the samples.

```quint
pure val sampleRateValues = Set(8000, 16000, 24000, 48000)

pure def earsRate(sampleRate: int): int = if (sampleRate == 8000) 16000 else sampleRate

pure def lawNoSampleIsLeftOut(sampleRate: int): bool =
  earsRate(sampleRate) >= sampleRate

pure def lawPhoneSoundIsDoubled(sampleRate: int): bool =
  sampleRate == 8000 implies earsRate(sampleRate) == 2 * sampleRate
```

### Only a turn that is over may be acted on

A turn is what one person says until they are done. The live ears tell when a turn begins, so the voice of Bluebox stops at once. They tell the words so far, and when the person is probably done. With that a program may begin to think about its answer. It says nothing and does nothing yet, because the person can go on, and then the draft is thrown away. Only when the ears say that the turn is over do its words come as said. A turn that ends without words is told as nothing said, and gets no answer.

```quint
type EarsSay = TheyStarted | MoreWords | MaybeOver | TheyGoOn | TurnOver
type Told = Began | WordsSoFar | Draft | DraftIsOff | Said | NothingSaid

pure def tells(says: EarsSay, hasWords: bool): Told =
  if (says == TheyStarted) Began
  else if (says == TheyGoOn) DraftIsOff
  else if (says == TurnOver) (if (hasWords) Said else NothingSaid)
  else if (says == MaybeOver and hasWords) Draft
  else WordsSoFar

pure def mayActOn(told: Told): bool = told == Said

pure def lawNothingIsDoneBeforeTheTurnIsOver(says: EarsSay, hasWords: bool): bool =
  mayActOn(tells(says, hasWords)) implies (says == TurnOver and hasWords)

pure def lawEveryTurnThatIsOverIsTold(hasWords: bool): bool =
  tells(TurnOver, hasWords) == Said or tells(TurnOver, hasWords) == NothingSaid
```

### A line that breaks comes back, and no word is lost

The service keeps the sound of the turn that is still open, at most 15 seconds of it, and otherwise the last two seconds. The ears need about a second to say that a turn is over, and the next sentence can begin in that second. So the sound since they first thought that it was probably over is kept for the next turn. When the line to the live ears breaks, it opens a new one and plays that sound again. The first try comes at once, and each wait is twice as long as the one before. A draft from before the break is thrown away. When the ears have been away for three seconds, or when three lines in a row broke before the ears said anything, the service says that they are gone and closes. The program at home then goes on with pieces. It kept the sound that was not said yet, also 15 seconds of an open turn and otherwise the last eight seconds, and its first piece begins with that. A line that breaks while it is being closed also comes back, until the last words are there.

```quint
pure val firstTryMillis = 100
pure val mostAwayMillis = 3000
pure val lastTryValues = Set(0, 100, 400, 1600)
pure val awayForValues = Set(0, 1, 100, 1500, 2999, 3000, 60000)

pure def keptMillis(isInTurn: bool): int = if (isInTurn) 15000 else 2000

pure def nextTryMillis(lastTry: int, awayFor: int): int = {
  val wait = if (lastTry < firstTryMillis) firstTryMillis else lastTry * 2
  val rest = mostAwayMillis - awayFor
  if (rest <= 0) 0
  else if (wait > rest) rest
  else wait
}

pure val emptyLinesValues = Set(0, 1, 2, 3, 4)

pure def earsAreGone(awayFor: int, emptyLines: int): bool =
  awayFor >= mostAwayMillis or emptyLines >= 3

pure def lawEarsThatAreGoneAreNotTriedAgain(lastTry: int, awayFor: int, emptyLines: int): bool =
  (awayFor >= 0 and emptyLines < 3) implies
    (earsAreGone(awayFor, emptyLines) iff nextTryMillis(lastTry, awayFor) == 0)

pure def lawTheEarsAreGoneAfterThreeSeconds(lastTry: int, awayFor: int): bool =
  awayFor >= 0 implies (
    nextTryMillis(lastTry, awayFor) >= 0 and
    (nextTryMillis(lastTry, awayFor) > 0 implies awayFor + nextTryMillis(lastTry, awayFor) <= mostAwayMillis)
  )

pure def lawAnOpenTurnIsKeptLonger(isInTurn: bool): bool =
  keptMillis(isInTurn) <= keptMillis(true)
```

### Ears that only the owner can bring back are gone at once, and the owner is told

Most trouble with the live ears passes. Four answers do not pass by themselves: our plan at Cartesia is used up (402), our key is no longer taken (401 or 403), or `Ink 2` is gone (404, or the name `model_not_found` in the answer). Then the service does not try again. It says at once that the ears are gone, so that a call goes on with pieces without three seconds of silence. The owner finds a note under "Needs you". It says what to do and names no customer. It goes away by itself as soon as the live ears hear somebody again.

```quint
type EarsTrouble = ItPasses | TheOwnerIsNeeded

pure val earsStatusValues = Set(0, 400, 401, 402, 403, 404, 408, 429, 500, 503)

pure def earsTrouble(earsStatus: int): EarsTrouble =
  if (earsStatus == 401 or earsStatus == 402 or earsStatus == 403 or earsStatus == 404) TheOwnerIsNeeded
  else ItPasses

pure def isTriedAgain(earsStatus: int, awayFor: int, emptyLines: int): bool =
  earsTrouble(earsStatus) == ItPasses and not(earsAreGone(awayFor, emptyLines))

pure def lawAKeyThatIsRefusedIsNotTriedAgain(awayFor: int, emptyLines: int): bool =
  not(isTriedAgain(401, awayFor, emptyLines)) and not(isTriedAgain(402, awayFor, emptyLines))

pure def lawTroubleThatPassesIsTriedAgain(earsStatus: int): bool =
  earsTrouble(earsStatus) == ItPasses implies isTriedAgain(earsStatus, 0, 0)
```

### Live sound is paid by the minute that was set aside, and only for the seconds that were sent

Before the first sound one minute is set aside, and when it is used up it is charged and the next one is set aside. So a call never costs more than the wallet has, and a stop, a removed key or a closed service ends the listening at the next minute. When the line ends or rests, the started seconds of the open minute are charged and the rest goes back. A minute in which the ears are gone for good costs nothing. Sound that is played again after a break is not charged again. In a [free call](./free.md) nothing is charged, and the line also tells when its three minutes are over.

```quint
type LiveEnd = MinuteIsFull | LineRests | TheyLeft | EarsAreGone

pure val minuteMillis = 60000
pure val sentMillisValues = Set(-1, 0, 1, 1000, 1001, 59001, 60000, 60001)

pure def secondsCharged(end: LiveEnd, sentMillis: int): int =
  if (end == EarsAreGone or sentMillis <= 0) 0
  else if (sentMillis >= minuteMillis) minuteMillis / 1000
  else (sentMillis + 999) / 1000

pure def lawNoMoreThanTheMinuteIsCharged(end: LiveEnd, sentMillis: int): bool =
  secondsCharged(end, sentMillis) >= 0 and secondsCharged(end, sentMillis) * 1000 <= minuteMillis

pure def lawEarsThatAreGoneCostNothing(sentMillis: int): bool =
  secondsCharged(EarsAreGone, sentMillis) == 0

pure def lawNoSoundCostsNothing(end: LiveEnd): bool =
  secondsCharged(end, 0) == 0
```

### On hold the line rests, and rest is free

Live ears cost the same for music and silence as for words. So the program at home sends nothing while it waits on hold. When it says so, or when no sound came for five seconds, the service lets the open turn end, closes the line to the ears and settles the minute. The next sound opens a new line. Sound that comes while the line opens waits and is then played, so the first word after the music is not lost.

```quint
pure val restAfterMillis = 5000
pure val quietForMillisValues = Set(0, 4999, 5000, 180000)

pure def lineRests(quietForMillis: int, wasAsked: bool): bool =
  wasAsked or quietForMillis >= restAfterMillis

pure def lawRestComesWhenAskedAndByItself(quietForMillis: int): bool =
  lineRests(quietForMillis, true) and
  (quietForMillis >= restAfterMillis implies lineRests(quietForMillis, false))
```
