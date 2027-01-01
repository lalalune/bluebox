# The Bluebox Sound

To speak into a phone call, the Mac needs a microphone that is only a program: Bluebox talks into it, and the call hears it. This is Bluebox's own one, so nobody has to buy or find a program of another maker. It is one small file in C, `apps/mac/sound/BlueboxSound.c`, written against Apple's public header for sound plug-ins, under the license of this repository. macOS loads it from `/Library/Audio/Plug-Ins/HAL`. The app carries it, puts it there and takes it away again.

## Story: Speak into a call without another maker's program

> As a person who never added anything like this, I want to press one button and type the password of my Mac, so that the other person hears Bluebox and I never see the word driver.

### Only what Bluebox says now is heard, and otherwise it is silent

The part has two ends that lead to each other. The call listens to the first one, a microphone with the name "Bluebox Sound". Bluebox speaks into the second one, because macOS turns down what programs play into the microphone of a call itself. Both ends run on one clock. Each piece of sound carries the moment it was spoken for, and only a listener of the same clock and the same moment gets it. Everything else is silence: when Bluebox is not running, when it is late, and after a new start. What goes in comes out unchanged. A speaking program may be ten milliseconds late without a gap in the voice.

```quint
pure def isHeard(spoken: bool, sameClock: bool, sameMoment: bool): bool =
  spoken and sameClock and sameMoment

pure def lawItIsSilentWhenNobodySpeaks(sameClock: bool, sameMoment: bool): bool =
  not(isHeard(false, sameClock, sameMoment))

pure def lawOldSoundIsNeverHeardAgain(spoken: bool, sameClock: bool): bool =
  not(isHeard(spoken, sameClock, false))
```

### Both ends always run at 48 kHz

Two ends with different rates would make every call silent. So there is only one rate, 48 kHz with two channels, and nothing that could change it. macOS converts for programs that want another one. A wish for another rate is refused and changes nothing.

```quint
pure val onlyRate = 48000
pure val wishedValues = Set(16000, 24000, 44100, 48000)
pure val wishedOfTheMicrophoneValues = Set(16000, 24000, 44100, 48000)
pure val wishedOfTheInnerEndValues = Set(16000, 24000, 44100, 48000)

pure def rateAfterAWish(wished: int): int =
  if (wished == onlyRate) wished else onlyRate

pure def lawBothEndsHaveTheSameRate(wishedOfTheMicrophone: int, wishedOfTheInnerEnd: int): bool =
  rateAfterAWish(wishedOfTheMicrophone) == rateAfterAWish(wishedOfTheInnerEnd)
```

### Nobody picks it by accident

A call uses the microphone that is chosen for the whole Mac, and macOS lets nobody choose a hidden one. So the first end stands in the list of microphones, and only there: it can never be chosen for music or alerts. The second end is hidden. It is in no list, and a program finds it only by its fixed name, `dev.bluebox.sound.far`.

```quint
type SoundEnd = MicrophoneEnd | InnerEnd
type SoundList = ListOfMicrophones | ListOfSpeakers

pure def isInTheList(end: SoundEnd, list: SoundList): bool =
  end == MicrophoneEnd and list == ListOfMicrophones

pure def lawNoMusicGoesIntoACall(end: SoundEnd): bool =
  not(isInTheList(end, ListOfSpeakers))

pure def lawTheInnerEndIsInNoList(list: SoundList): bool =
  not(isInTheList(InnerEnd, list))
```

#### Hidden, not locked

Another program on the same Mac that knows the fixed name can speak into the call, and macOS asks nobody for that. A program that may use the microphone can listen to "Bluebox Sound" and hears what Bluebox says, never the other person. BlackHole is just as open.

A lock would have to know which program speaks. macOS gives the part the number of each program, and the part could look up who signed it. We leave that out for now, for three reasons. It works only for copies signed with a certificate, and there is none yet. The part runs in a closed room of macOS, and nobody knows if it may look at other programs from there. And it would stop little: a program that runs with the rights of the person can also press Bluebox's own buttons or change its files. So we say it plainly on the page about privacy instead.

The part also counts how many pieces of sound were spoken and heard. Any program can read these numbers. They hold no sound, and they prove that the part works without recording anything.

### One press and the Mac's password, never in a call

The person presses "Add the Bluebox sound", macOS asks for the password, and the tick comes by itself. To start the part, the sound of the whole Mac stops for a moment and starts again. A call would lose its sound, so nothing is added or removed while somebody talks. The app looks before it asks for the password, and once more right before the sound stops, because a call can come in while the question stands open.

A call is a program that listens and plays at the same time, the phone of macOS as soon as it listens, and Bluebox itself from the moment it prepares a call. An answer that is not clear counts as a call. A program that only listens is a recording, or one that always listens: the question for the password names it, and the person decides. It is not refused, because some Macs have such a program running for weeks.

```quint
type SoundUse = NobodyListens | SomebodyRecords | SomebodyTalks | NoClearAnswer
type SoundPress = AsksForThePassword | WaitsForTheEndOfTheCall | HasNothingToDo

pure def maySoundStop(use: SoundUse): bool =
  use == NobodyListens or use == SomebodyRecords

pure def soundPress(isNeeded: bool, use: SoundUse): SoundPress =
  if (not(isNeeded)) HasNothingToDo
  else if (maySoundStop(use)) AsksForThePassword
  else WaitsForTheEndOfTheCall

pure def soundStops(beforeThePassword: SoundUse, rightBefore: SoundUse): bool =
  soundPress(true, beforeThePassword) == AsksForThePassword and maySoundStop(rightBefore)

pure def lawTheSoundNeverStopsInACall(beforeThePassword: SoundUse, rightBefore: SoundUse): bool =
  soundStops(beforeThePassword, rightBefore) implies
    (rightBefore != SomebodyTalks and rightBefore != NoClearAnswer)
```

### Only the part this app brought goes in

The part runs for everybody on this Mac, so it goes in with the rights of the owner. Before the question for the password the app checks its own seal, and with it every file of the part it carries. After the password a copy is made in the folder of macOS, and only this copy is checked and used: it must have exactly the content that the app brought, not only the same name. An app with a certificate also asks for its own maker. So a program that swaps the part, before or after the password, gets nothing in.

```quint
pure def goesIn(appIsWhole: bool, hasTheSameContent: bool, appHasAMaker: bool, hasTheSameMaker: bool): bool =
  appIsWhole and hasTheSameContent and (appHasAMaker implies hasTheSameMaker)

pure def lawAnotherContentNeverGoesIn(appIsWhole: bool, appHasAMaker: bool, hasTheSameMaker: bool): bool =
  not(goesIn(appIsWhole, false, appHasAMaker, hasTheSameMaker))
```

### There is always a way on

The app looks at the part on the Mac each time, not only for its name. A newer part reaches everybody who has an older one, also when BlackHole is there. A part that is damaged or not ours is replaced. When the part does not show up after 15 seconds, the person is asked to restart the Mac, but only once: after a restart there are "Try again" and "Remove it".

`apps/mac/sound/versions.txt` ties each version to its source. When the source changes and the number does not, nothing is built, because the change would reach nobody.

```quint
type SoundThere = NoPart | DamagedPart | OlderPart | CurrentPart
type SoundNeed = NeedsNothing | NeedsThePart | NeedsARestart

pure def soundNeed(there: SoundThere, isListed: bool, hasBlackHole: bool, hasRestarted: bool): SoundNeed =
  if (there == DamagedPart or there == OlderPart) NeedsThePart
  else if (there == NoPart and hasBlackHole) NeedsNothing
  else if (there == NoPart) NeedsThePart
  else if (isListed) NeedsNothing
  else if (hasRestarted) NeedsThePart
  else NeedsARestart

pure def lawANewerPartReachesEverybody(isListed: bool, hasBlackHole: bool, hasRestarted: bool): bool =
  soundNeed(OlderPart, isListed, hasBlackHole, hasRestarted) == NeedsThePart

pure def lawADamagedPartIsAlwaysReplaced(isListed: bool, hasBlackHole: bool, hasRestarted: bool): bool =
  soundNeed(DamagedPart, isListed, hasBlackHole, hasRestarted) == NeedsThePart

pure def lawNobodyIsSentToRestartASecondTime(there: SoundThere, isListed: bool, hasBlackHole: bool): bool =
  soundNeed(there, isListed, hasBlackHole, true) != NeedsARestart
```

### A part that silences the Mac does not stay

After the change, the same step with the rights of the owner waits up to 15 seconds until the sound service runs again and the speakers from before are back. Headphones without a cable may need longer, so there any speaker is enough. When the sound does not come back, the part goes out again, the old one comes back and the sound starts once more. Only when that does not help either, the person restarts the Mac.

```quint
type SoundAfter = PartStays | EverythingIsAsBefore | PersonRestartsTheMac

pure def soundAfter(isBackWithThePart: bool, isBackWithoutIt: bool): SoundAfter =
  if (isBackWithThePart) PartStays
  else if (isBackWithoutIt) EverythingIsAsBefore
  else PersonRestartsTheMac

pure def lawAPartThatSilencesTheMacGoesOut(isBackWithoutIt: bool): bool =
  soundAfter(false, isBackWithoutIt) != PartStays
```

### Bluebox's own part comes first, and BlackHole still works

Bluebox speaks through its own part when it is there. A person who already has BlackHole 2ch needs nothing new.

```quint
type SpeaksThrough = ThroughItsOwnPart | ThroughBlackHole | ThroughNothing

pure def speaksThrough(hasOwnPart: bool, hasBlackHole: bool): SpeaksThrough =
  if (hasOwnPart) ThroughItsOwnPart
  else if (hasBlackHole) ThroughBlackHole
  else ThroughNothing

pure def lawEitherOneIsEnough(hasOwnPart: bool, hasBlackHole: bool): bool =
  speaksThrough(hasOwnPart, hasBlackHole) == ThroughNothing iff not(hasOwnPart or hasBlackHole)
```

### A Mac without another microphone can call too

On a Mac mini, or a MacBook with a closed lid, macOS may choose "Bluebox Sound" by itself, because there is no other microphone. A call works there like everywhere else. When a real microphone is there, the call gives that one back at its end, so nobody has to choose anything first.

```quint
type GivesBack = TheOneFromBefore | ARealOne | NothingToGiveBack

pure def givesBack(ourOwnWasChosen: bool, hasARealOne: bool): GivesBack =
  if (not(ourOwnWasChosen)) TheOneFromBefore
  else if (hasARealOne) ARealOne
  else NothingToGiveBack

pure def lawARealMicrophoneIsNeverLeftOut(ourOwnWasChosen: bool): bool =
  givesBack(ourOwnWasChosen, true) != NothingToGiveBack
```

### Taking it off leaves nothing behind

"Remove the Bluebox sound" is in the menu as long as the part is there. The question says to do this before the app goes into the Trash, because the part stays when only the app goes. Before the part goes, a real microphone is chosen again if ours was. Folders that a cut-off change left are deleted, too. When this Mac cannot say whether a call runs, the part goes and the sound is not stopped: the Mac forgets the part with the next restart.

A person who already threw the app away opens Terminal and gives this one line. It stands in the README and belongs on the help page of the website:

`sudo rm -rf /Library/Audio/Plug-Ins/HAL/BlueboxSound.driver; sudo killall coreaudiod`

```quint
type RemovalAnswer = GoesAndSoundStartsAgain | GoesAndMacRestartsLater | StaysUntilTheCallIsOver

pure def removalAnswer(use: SoundUse): RemovalAnswer =
  if (use == SomebodyTalks) StaysUntilTheCallIsOver
  else if (maySoundStop(use)) GoesAndSoundStartsAgain
  else GoesAndMacRestartsLater

pure def lawRemovingCutsNoCall(use: SoundUse): bool =
  removalAnswer(use) == GoesAndSoundStartsAgain implies (use == NobodyListens or use == SomebodyRecords)
```

#### What is proven and what is not, December 31, 2026

`apps/mac/sound/test/run.sh` loads the part into a test program the way macOS does and calls it like the sound service, without adding it to a Mac. Sound comes out sample by sample as it went in. `SoundPartTests.swift` adds, replaces and removes the real part in a folder of its own, with a pretend sound service. The part was never loaded by macOS itself and never used in a call. So nobody knows yet if it appears without a restart, if it stays loud in a call and if Bluebox still needs the yes for the microphone. Until one real call was heard through it, the app offers the old way: `SoundPart.isOffered` is off.
