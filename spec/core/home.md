# What Stays at Home

Bluebox on the person's own Mac keeps every call, picks the voice and shows what is left. This page says what it shows and what it deletes. How a call gets its answer stands in [Call](../call/), and how a voice is made in [Copied Voices](../cloud/voices.md).

## Story: Look back at my calls

> As somebody who lets Bluebox call, I want to see every past call, find a word that somebody said, read the whole talk, and delete one call or all of them, so that I always know what was said in my name and nobody else does.

### Every call that is over stays on this Mac until the person deletes it

The list holds every real call that is over, the newest first, with its name, number, length, ending, answer and the sentence that proves it. Practice calls are not in it, a call that was prepared and never dialed is not, and neither is one that still runs or may still be on the line, because that one has its own place. The list comes in pages of 50. The next page begins right after the last call of the page before, so no call is shown twice and none is left out, also when two calls began in the same moment or a call was deleted in between. Opening a call shows its task and every word of both sides in order. There is no sound to listen to, because Bluebox keeps none.

The calls and their words stay on this Mac. A search runs here and sends nothing anywhere. It looks through names, numbers, tasks, answers and every word of both sides. Capital letters, accents and signs make no difference, a number is found however it is written, and every word of the search must be in the same call. The list then also shows the sentence in which most of the words were said.

```quint
pure val callsOnAPage = 50

pure def isPast(isPractice: bool, wasDialed: bool, hasEnded: bool, mayBeOnTheLine: bool): bool =
  not(isPractice) and wasDialed and hasEnded and not(mayBeOnTheLine)

pure def lawACallOnTheLineIsNeverCalledPast(isPractice: bool, wasDialed: bool, hasEnded: bool): bool =
  not(isPast(isPractice, wasDialed, hasEnded, true)) and not(isPast(isPractice, wasDialed, false, false))

pure def lawACallThatNeverRangIsNotInTheList(isPractice: bool, hasEnded: bool, mayBeOnTheLine: bool): bool =
  not(isPast(isPractice, false, hasEnded, mayBeOnTheLine))
```

### Deleting takes every word of a call, and all calls go only when none is running

Deleting one call takes its words, its answer and the wish that it belongs to. Deleting all of them takes the calls that were practised or only prepared as well. While a call runs, may still be on the line, or a wish is on its way, nothing is deleted and Bluebox says why: a call that nobody can see any more could not be hung up either. Saved numbers, saved wishes, the voice and the account stay.

```quint
pure def mayDeleteAll(someCallIsRunning: bool, someMayBeOnTheLine: bool, aWishIsOnItsWay: bool): bool =
  not(someCallIsRunning) and not(someMayBeOnTheLine) and not(aWishIsOnItsWay)

pure def lawNothingIsDeletedBehindARunningCall(someMayBeOnTheLine: bool, aWishIsOnItsWay: bool): bool =
  not(mayDeleteAll(true, someMayBeOnTheLine, aWishIsOnItsWay))

pure def lawNothingIsDeletedWhileALineMayBeOpen(someCallIsRunning: bool, aWishIsOnItsWay: bool): bool =
  not(mayDeleteAll(someCallIsRunning, true, aWishIsOnItsWay))
```

## Story: Pick who speaks for me and see what I have left

> As somebody who lets Bluebox call, I want to hear the voices, pick one, and see my plan and my minutes, so that calls sound right and never stop as a surprise.

### The picked voice speaks while it is there, and there is always one that speaks if there is any

The person picks a ready voice or an own one, and that choice stays on this Mac. The Control Panel shows the same voices in its Voice tab and in the list of a call. A call that names one of them speaks with that one, and a call that names none speaks with the picked one. When the picked voice is gone, the newest own voice speaks, and without one the first ready voice. A new own voice is picked at once. The first time a voice is heard it comes from the service, and after that from this Mac. Deleting an own voice also deletes every sound of it on this Mac.

```quint
type Speaker = ThePickedVoice | TheNewestOwnVoice | TheFirstReadyVoice | NoVoiceYet

pure def whoSpeaks(pickedIsThere: bool, hasOwnVoice: bool, hasReadyVoice: bool): Speaker =
  if (pickedIsThere) ThePickedVoice
  else if (hasOwnVoice) TheNewestOwnVoice
  else if (hasReadyVoice) TheFirstReadyVoice
  else NoVoiceYet

pure def lawThePickedVoiceSpeaksWhileItIsThere(hasOwnVoice: bool, hasReadyVoice: bool): bool =
  whoSpeaks(true, hasOwnVoice, hasReadyVoice) == ThePickedVoice

pure def lawAnOwnVoiceIsNotPassedOverForAReadyOne(hasReadyVoice: bool): bool =
  whoSpeaks(false, true, hasReadyVoice) == TheNewestOwnVoice

pure def lawSomebodySpeaksIfAnybodyCan(pickedIsThere: bool, hasOwnVoice: bool, hasReadyVoice: bool): bool =
  (hasOwnVoice or hasReadyVoice) implies whoSpeaks(pickedIsThere, hasOwnVoice, hasReadyVoice) != NoVoiceYet
```

### The minutes left are the ones the website counts, and paying stays on the website

The app shows the plan, until when it is paid, the email address of the account and about how many call minutes are left. It counts the minutes from the money that is left, in the same way as [the page about calls](../console/calls.md), so both always say the same. A plan that ends says when it ends and not when it renews. Without a plan the app says whether the [free call](../cloud/free.md) is still there. Nothing in the app takes money: one link opens the website.

```quint
import calls as Calls from "../console/calls"

pure val moneyLeftValues = Set(-1, 0, 69999, 70000, 9000000)
pure val letterMicrosValues = Set(0, 100)
pure val secondMicrosValues = Set(0, 100)
pure val tokenMicrosValues = Set(0, 2)

pure def minutesLeft(moneyLeft: int, letterMicros: int, secondMicros: int, tokenMicros: int): int =
  Calls::callMinutes(moneyLeft, Calls::callMinuteMicros(letterMicros, secondMicros, tokenMicros))

pure def lawNoMoneyIsNoMinutes(letterMicros: int, secondMicros: int, tokenMicros: int): bool =
  minutesLeft(0, letterMicros, secondMicros, tokenMicros) == 0
```
