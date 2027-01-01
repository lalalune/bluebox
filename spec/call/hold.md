# On Hold and in Phone Menus

Many calls do not start with a person. They start with a recorded voice, a menu that wants a key, and music. This page says how Bluebox gets through that without talking to a machine, without pressing a wrong key, and without missing the person who comes in the end. What a call is, how long it may last and how it ends stands in [Call](./index.md).

## Story: Wait on hold and get through a menu

> As somebody who hates waiting on the phone, I want Bluebox to press the right key, wait quietly while the music plays and start talking the moment a real person comes, so that I get my time back.

### Bluebox always knows what it hears, and speaks only to a person or to a menu that has finished

At any moment the line is one of these: a person talks, somebody talks and it is not clear yet who, a recording talks, music plays, it rings, it is quiet, or the line is dead. Bluebox speaks only while the line is quiet, and only when a person is there or a recording that asks for something has finished. When a key may be pressed has its own rule below. It says nothing at all during music, during ringing and while a recording talks, and "your call is important to us" is a recording. Singing belongs to the music. How a call begins when nobody says anything stands in [Call](./index.md). The one exception on hold is the goodbye when the waiting time is over or the hosted service has gone: it is said once, whatever plays, and then Bluebox hangs up. When nobody in this call has heard the AI sentence yet, there is no goodbye either, as [Who talks when](./talk.md) says. When the ears or the brain fail in passing while nobody is there, nothing is said, because there is nobody to ask. When they fail three times in a row, the wait is over.

Soft music under somebody who talks, such as the radio in a shop, does not count as music while that person is there. Louder music does, because it means that the call was put on hold.

In a restaurant or a call centre other people talk behind the person. Bluebox goes by the voice of the person who picked up: whatever is clearly softer, 7 decibels or more, is somebody else and counts as quiet. So the person gets an answer although the room is never silent, and nobody else does. A person has finished when the ears say so, or when what they said may be complete and their own voice has been quiet for 0.8 seconds.

Many phone systems say "Hello!" first and go on after a pause. So a single hello right after the pick-up is answered only when nothing has followed for 1.3 seconds.

```quint
type OnTheLine = PersonTalks | SomebodyTalks | RecordingTalks | HoldMusic | LineRings | QuietLine | LineDead

pure def maySpeak(line: OnTheLine, personIsThere: bool, menuWaits: bool): bool =
  line == QuietLine and (personIsThere or menuWaits)

pure def lawNothingIsSaidOnHold(line: OnTheLine, personIsThere: bool, menuWaits: bool): bool =
  (line == HoldMusic or line == RecordingTalks or line == LineRings) implies
    not(maySpeak(line, personIsThere, menuWaits))

pure def lawNobodyIsTalkedOver(line: OnTheLine, personIsThere: bool, menuWaits: bool): bool =
  maySpeak(line, personIsThere, menuWaits) implies line == QuietLine

pure def lawNobodyAsksSoNobodyIsAnswered(line: OnTheLine): bool =
  not(maySpeak(line, false, false))
```

### Every new person hears first that they talk with an AI, and it is not repeated while they talk

A new person hears the same first words as at the start of every call: the AI sentence with the name of the person who calls, and then what the call is about. Whoever talks first after music, a recording, ringing or a promise to put the call through counts as a new person, and so does a voice after 20 quiet seconds. Bluebox cannot tell whether it is the same person who is back. So whoever comes later in the call hears the AI sentence again, and then Bluebox goes on from what they just said: it answers them, or it says what the call is about when they do not know yet. While the same person goes on talking nothing is repeated. When somebody asks to wait, Bluebox keeps quiet and answers only when it stays quiet and no music starts. Whoever only says "one moment, please" before anybody has talked gets no answer at all: the wait goes on.

A person does not say the same sentence again and again. A sentence of more than three words that comes for the third time is a recording, however friendly it is, and is not answered again. A few unclear words, such as "Billing", are a person when the line then stays quiet for three seconds, and already after one and a half when it rang right before.

An answering machine gets the first words as a message, after its beep, or after four quiet seconds when no beep comes. Then Bluebox says goodbye, hangs up and tells the person "Left a message, nobody picked up". A mailbox that is full or not set up gets nothing, and the person reads "The mailbox takes no message, nobody picked up". A machine that asks who is calling and why, before it rings anybody, hears the same first words, and so does one that wants to hear that the caller is no robot. Bluebox never tells a machine that it is a person, not with words and not with a key.

```quint
pure val quietSecondsOfANewPerson = 20
pure val quietSecondsValues = Set(0, 1, 19, 20, 21, 600)

pure def isSomebodyNew(talkedBefore: bool, wasOnHold: bool, wasPassedOn: bool, quietSeconds: int): bool =
  not(talkedBefore) or wasOnHold or wasPassedOn or quietSeconds >= quietSecondsOfANewPerson

pure def lawAfterTheHoldEverybodyIsNew(talkedBefore: bool, wasPassedOn: bool, quietSeconds: int): bool =
  isSomebodyNew(talkedBefore, true, wasPassedOn, quietSeconds)

pure def lawTheFirstPersonIsNew(wasOnHold: bool, wasPassedOn: bool, quietSeconds: int): bool =
  isSomebodyNew(false, wasOnHold, wasPassedOn, quietSeconds)

pure def lawTheSamePersonHearsItOnce(quietSeconds: int): bool =
  quietSeconds < quietSecondsOfANewPerson implies not(isSomebodyNew(true, false, false, quietSeconds))
```

### Only phone keys are pressed, at most 12 at a time, and never a number that nobody wrote

The brain may answer a menu with keys instead of words. Code checks this answer before a tone is made: only 0 to 9, `*` and `#`, at most 12 at a time, with commas as pauses, and nothing else in the answer. Keys next to words are not pressed, and they are not read out either. Keys are pressed for a menu and never while a person talks with Bluebox. A sentence of a person that only sounds like a menu, such as "Could you please say that again?", is not one. What Bluebox says to a machine that wants words has at most 16 words, and every number in it follows the same rules as the keys, also when it is said in words such as "forty-one".

One key is pressed only when the words that were really heard name it, such as "press two" or "for service, two", or when this one digit is a number that stands in what the person wrote, such as the number of guests. A key that no menu named is never tried, not even 0. Two digits or more are a number. A number is pressed only when it stands in what the person wrote for this call, or when the recording itself said it and it has at most 6 digits, such as an extension. So a card, a bank account, a PIN or an identity number is never pressed unless the person wrote it down for this call, and nobody gets one out of Bluebox digit by digit. Each tone lasts 160 thousandths of a second, because old systems miss tones under 100.

```quint
pure val mostKeysAtOnce = 12
pure val longestSaidNumber = 6
pure val toneMilliseconds = 160
pure val shortestToneMilliseconds = 100

pure val keyCountValues = Set(0, 1, 2, 6, 7, 12, 13)
pure val digitsValues = Set(0, 1, 2, 6, 7, 12)

pure def numberIsKnown(digits: int, isWritten: bool, isSaid: bool): bool =
  digits >= 1 and (isWritten or (digits > 1 and isSaid and digits <= longestSaidNumber))

pure def mayPress(menuWaits: bool, onlyPhoneKeys: bool, keyCount: int, isNamed: bool, digits: int, isWritten: bool, isSaid: bool): bool =
  menuWaits and onlyPhoneKeys and keyCount >= 1 and keyCount <= mostKeysAtOnce and
  ((keyCount == 1 and isNamed) or numberIsKnown(digits, isWritten, isSaid))

pure def lawNoKeyThatNobodyNamed(menuWaits: bool, onlyPhoneKeys: bool, isSaid: bool): bool =
  not(mayPress(menuWaits, onlyPhoneKeys, 1, false, 1, false, isSaid)) and not(mayPress(menuWaits, onlyPhoneKeys, 1, false, 0, false, isSaid))

pure def lawNoLongNumberThatNobodyWrote(menuWaits: bool, onlyPhoneKeys: bool, keyCount: int, digits: int, isSaid: bool): bool =
  (keyCount > 1 and digits > longestSaidNumber) implies not(mayPress(menuWaits, onlyPhoneKeys, keyCount, true, digits, false, isSaid))

pure def lawNoNumberOutOfNowhere(menuWaits: bool, onlyPhoneKeys: bool, keyCount: int, isNamed: bool, digits: int): bool =
  keyCount > 1 implies not(mayPress(menuWaits, onlyPhoneKeys, keyCount, isNamed, digits, false, false))

pure def lawAtMostTwelveKeys(menuWaits: bool, onlyPhoneKeys: bool, keyCount: int, isNamed: bool, digits: int, isWritten: bool, isSaid: bool): bool =
  mayPress(menuWaits, onlyPhoneKeys, keyCount, isNamed, digits, isWritten, isSaid) implies (keyCount >= 1 and keyCount <= mostKeysAtOnce)

pure def lawNoKeysForAPerson(onlyPhoneKeys: bool, keyCount: int, isNamed: bool, digits: int, isWritten: bool, isSaid: bool): bool =
  not(mayPress(false, onlyPhoneKeys, keyCount, isNamed, digits, isWritten, isSaid))
```

### A menu is heard to its end before a key is pressed

Real ears write a menu down in pieces, one for each choice, and many menus pause between two choices or begin again without a pause. So a menu counts as heard only when it has been quiet for 2.6 seconds, or when it begins again. Only then may a key go out, and the brain has been given all the words of the menu together. Nothing is ever decided by how a recording begins, because a new menu can begin with the same words as the old one.

When no choice is right yet, Bluebox waits for more. After 5 quiet seconds, or when the menu begins again, nothing more comes. Then the brain is asked once more and may also say in a few words what the caller wants, or stay on the line. An offer to call back, a survey and advertising are never taken, but a key that keeps the place in the line is pressed.

A key disturbs nobody, so it may also go out while soft music plays under the menu or after it, and in the short gap after a sentence of a menu that has begun again. It never goes out while somebody is talking.

```quint
pure val menuPauseMillis = 2600
pure val nothingMoreMillis = 5000
pure val quietMillisValues = Set(0, 700, 2599, 2600, 4999, 5000)

pure def menuIsHeard(quietMillis: int, beginsAgain: bool): bool =
  beginsAgain or quietMillis >= menuPauseMillis

pure def nothingMoreComes(quietMillis: int, beginsAgain: bool): bool =
  beginsAgain or quietMillis >= nothingMoreMillis

pure def keyMayGoOut(quietMillis: int, beginsAgain: bool, somebodyTalks: bool): bool =
  menuIsHeard(quietMillis, beginsAgain) and not(somebodyTalks)

pure def lawNoKeyInTheMiddleOfAMenu(quietMillis: int, somebodyTalks: bool): bool =
  quietMillis < menuPauseMillis implies not(keyMayGoOut(quietMillis, false, somebodyTalks))

pure def lawNoKeyWhileSomebodyTalks(quietMillis: int, beginsAgain: bool): bool =
  not(keyMayGoOut(quietMillis, beginsAgain, true))

pure def lawTheEndComesAfterTheLastWords(quietMillis: int, beginsAgain: bool): bool =
  nothingMoreComes(quietMillis, beginsAgain) implies menuIsHeard(quietMillis, beginsAgain)
```

### The person chooses how long to wait, 20 minutes unless they say otherwise

The waiting time counts all the time without a person, from the moment somebody or something picks up. It stands still while a person is there. It is 20 minutes, or what the person chose from 1 to 25. Nothing longer is taken, because no call lasts longer than 30 minutes, whichever way it was placed, and 5 of them are kept for talking. When the time is over and somebody talks just then, or the music has just stopped, Bluebox finds out first who it is. Then it says one kind goodbye if somebody was there before, hangs up and tells the person "Waited 20 minutes, nobody came". After the goodbye it listens for 2 more seconds. When somebody talks then, it stays and greets them.

```quint
pure val usualHoldMinutes = 20
pure val mostHoldMinutes = 25
pure val minutesKeptForTalking = 5

pure val chosenValues = Set(-1, 0, 1, 20, 25, 26, 90)
pure val waitedSecondsValues = Set(0, 59, 60, 1199, 1200, 1500, 9000)

pure def holdMinutes(chosen: int): int =
  if (chosen < 1) usualHoldMinutes
  else if (chosen > mostHoldMinutes) mostHoldMinutes
  else chosen

pure def waitedLongEnough(waitedSeconds: int, chosen: int): bool =
  waitedSeconds >= holdMinutes(chosen) * 60

pure def lawNoWaitIsLongerThanAllowed(chosen: int): bool =
  holdMinutes(chosen) >= 1 and holdMinutes(chosen) <= mostHoldMinutes

pure def lawAWaitHasItsWholeTime(waitedSeconds: int, chosen: int): bool =
  waitedSeconds < holdMinutes(chosen) * 60 implies not(waitedLongEnough(waitedSeconds, chosen))

pure def lawEveryWaitEnds(waitedSeconds: int, chosen: int): bool =
  waitedSeconds >= mostHoldMinutes * 60 implies waitedLongEnough(waitedSeconds, chosen)

pure val listensAfterGoodbyeMillis = 2000
pure val sinceGoodbyeMillisValues = Set(0, 1999, 2000, 9000)

pure def mayHangUp(sinceGoodbyeMillis: int, somebodyTalks: bool): bool =
  sinceGoodbyeMillis >= listensAfterGoodbyeMillis and not(somebodyTalks)

pure def lawNobodyIsHungUpOnWhileTheyTalk(sinceGoodbyeMillis: int): bool =
  not(mayHangUp(sinceGoodbyeMillis, true))
```

### The ears are open whenever somebody may talk, and rest while the same sound goes on

Live ears cost a little for every second, so Bluebox takes the simple way: they are open whenever somebody may talk, and all the time while a person is there. It rather hears an announcement ten times than one person too late.

Bluebox knows the sound of the line by itself. Music, ringing, noise or silence that goes on as before lets the ears rest 3 seconds after the last new sound and 2 seconds after the last words. Every sound that is new, such as a voice or music that stops, opens them again, and they also get the second before it, so no first word is lost. After 30 seconds of rest at most they listen for a moment, in case somebody sounds like the music. So music costs next to nothing, an announcement is paid each time it comes, and 20 minutes on hold with an announcement every 45 seconds are about 7 and a half minutes of listening.

When live ears are not open or go away in the middle of a call, Bluebox cuts out each voice itself and sends it as a piece, as [The Ears](../cloud/ears.md) says. The words of a turn that was open then are sent again and not lost.

Thinking costs money, too. While nobody is there the brain is asked only about a menu, at most three times about the same one, and about a voice whose words do not say who it is. Such a question is asked at most 5 times and once more for each minute of waiting. Nothing is fetched from the hosted voice while Bluebox waits.

```quint
pure val firstQuestions = 5
pure val secondsAfterANewSound = 3
pure val secondsAfterWords = 2
pure val mostSecondsOfRest = 30
pure val askedValues = Set(0, 4, 5, 25, 30, 31)
pure val sinceNewSoundValues = Set(0, 2, 3, 29, 30, 600)
pure val sinceWordsValues = Set(0, 1, 2, 600)

pure def earsListen(personIsThere: bool, sinceNewSound: int, sinceWords: int): bool =
  personIsThere or sinceNewSound < secondsAfterANewSound or sinceWords < secondsAfterWords

pure def earsHaveRestedEnough(sinceNewSound: int): bool =
  sinceNewSound >= mostSecondsOfRest

pure def mayAskTheBrain(asked: int, waitedSeconds: int): bool =
  asked < firstQuestions + waitedSeconds / 60

pure def lawAPersonIsAlwaysHeard(sinceNewSound: int, sinceWords: int): bool =
  earsListen(true, sinceNewSound, sinceWords)

pure def lawANewSoundOpensTheEars(personIsThere: bool, sinceWords: int): bool =
  earsListen(personIsThere, 0, sinceWords)

pure def lawTheSameMusicIsNotPaid(sinceNewSound: int, sinceWords: int): bool =
  (sinceNewSound >= secondsAfterANewSound and sinceWords >= secondsAfterWords) implies not(earsListen(false, sinceNewSound, sinceWords))

pure def lawAWholeWaitNeedsFewQuestions(asked: int, waitedSeconds: int): bool =
  (asked >= firstQuestions + mostHoldMinutes and waitedSeconds < (mostHoldMinutes + 1) * 60) implies not(mayAskTheBrain(asked, waitedSeconds))
```

### The person reads in one line what happens on the line

The line says how long Bluebox has been waiting, which key it pressed and that somebody is there: "On hold for 6 minutes", "A menu: pressed 2", "Somebody is there". When a person picks up at once there is nothing to show. "A mailbox answers" and "A machine asks who is calling" are shown the same way. What a recording said is kept with the words of the call, each recording once and at most 12 of them, and is never counted as something a person said. When the line closes behind a recording and nobody ever came, the person reads what it said: "Only a recording answered". Started minutes are not counted. A number with more than two keys is not shown, only how many keys it had.

```quint
pure def wholeMinutes(waitedSeconds: int): int =
  if (waitedSeconds < 0) 0 else waitedSeconds / 60

pure def lawNoMinuteIsInvented(waitedSeconds: int): bool =
  waitedSeconds >= 0 implies (
    wholeMinutes(waitedSeconds) * 60 <= waitedSeconds and
    waitedSeconds < (wholeMinutes(waitedSeconds) + 1) * 60
  )
```
