# The Mac App

The Mac app carries everything Bluebox needs to call from a person's own iPhone, so nobody has to open Terminal. It holds the program of this repository, starts it, shows its pages in one window and tells in the menu bar what is going on. It decides nothing about calls: whether a number may be called, whether the line is closed and whether a person said yes is still up to the program, by the rules in [Policy](../policy/) and [Call](../call/). The app lives in `apps/mac`, needs macOS 14.4 or later, and uses the same data folder as the command, so the saved numbers, the stop switch and the one phone line are shared.

## Story: Use Bluebox like any other app

> As a person who never opened Terminal, I want an icon that I press, a window that shows Bluebox, and a small sign that tells me when a call runs, so that Bluebox is just there and I can always hang up.

### Bluebox never quits while a call may still be on the line

The program and its call end with the app, so the app asks the program before it goes. It quits by itself only when the line is quiet. In a call it offers to hang up first. When a hang-up was never proved, the person settles that in the window first. When the program does not answer, the last thing it said counts, and a program that could have begun a call since then is not trusted: a person looks at the iPhone and says that there is no call. The app ends the program by force only after a quiet answer or the word of a person who looked, and never while the program still names a call. While a call runs the Mac does not go to sleep by itself.

```quint
type PhoneLine = QuietLine | CallOnTheLine | UnprovedLine | NoWordOfTheLine
type QuitAnswer = QuitsNow | HangsUpFirst | SettlesFirst | PersonLooksFirst

pure def quitAnswer(line: PhoneLine, quietBefore: bool, couldHoldACall: bool): QuitAnswer =
  if (line == QuietLine) QuitsNow
  else if (line == CallOnTheLine) HangsUpFirst
  else if (line == UnprovedLine) SettlesFirst
  else if (quietBefore and not(couldHoldACall)) QuitsNow
  else PersonLooksFirst

pure def lawItQuitsByItselfOnlyWhenNoCallCanBeThere(line: PhoneLine, quietBefore: bool, couldHoldACall: bool): bool =
  quitAnswer(line, quietBefore, couldHoldACall) == QuitsNow implies
    (line == QuietLine or (line == NoWordOfTheLine and quietBefore and not(couldHoldACall)))

pure def lawASilentProgramThatHadACallIsLookedAt(couldHoldACall: bool): bool =
  quitAnswer(NoWordOfTheLine, false, couldHoldACall) == PersonLooksFirst
```

### The menu says what is going on

A call that may still be on the line is said before anything else. The menu says "running", "in a call with" and the name, or "needs you" and why. The app needs a person when a hang-up was not proved, when the program can't start or does not answer for 15 seconds, and while this Mac is not ready for calls. "Hang up" is in the menu as long as there is a call that is not proved to be over. A state of a call that the app does not know counts as a call.

```quint
type MenuWords = SaysMaybeOnTheLine | SaysCannotStart | SaysInACall | SaysStarting | SaysNoAnswer | SaysNotReady | SaysRunning

pure val patienceSeconds = 15
pure val silentSecondsValues = Set(0, 15, 16)

pure def menuWords(line: PhoneLine, starting: bool, broken: bool, silentSeconds: int, ready: bool): MenuWords =
  if (line == UnprovedLine) SaysMaybeOnTheLine
  else if (broken) SaysCannotStart
  else if (line == CallOnTheLine) SaysInACall
  else if (starting) SaysStarting
  else if (silentSeconds > patienceSeconds) SaysNoAnswer
  else if (not(ready)) SaysNotReady
  else SaysRunning

pure def lawAnUnprovedLineIsAlwaysSaidFirst(starting: bool, broken: bool, silentSeconds: int, ready: bool): bool =
  menuWords(UnprovedLine, starting, broken, silentSeconds, ready) == SaysMaybeOnTheLine

pure def lawRunningMeansThatNothingIsWrong(line: PhoneLine, starting: bool, broken: bool, silentSeconds: int, ready: bool): bool =
  menuWords(line, starting, broken, silentSeconds, ready) == SaysRunning implies
    (line != UnprovedLine and line != CallOnTheLine and not(starting) and not(broken) and silentSeconds <= patienceSeconds and ready)
```

### Bluebox comes back by itself, but not for ever

When the program ends by itself, the app starts it again after 1, 2, 5, 10 and 20 seconds. When it ends a sixth time within five minutes, the app stops trying and asks the person. A program that was already running with the same data folder, started in Terminal, is used and never stopped by the app. One that this app started before it was closed by force is taken back.

```quint
pure val endsValues = Set(0, 1, 2, 3, 4, 5, 6, 7)

pure def secondsBeforeStartingAgain(ends: int): int =
  if (ends <= 1) 1
  else if (ends == 2) 2
  else if (ends == 3) 5
  else if (ends == 4) 10
  else 20

pure def startsAgain(ends: int): bool =
  ends <= 5

pure def lawItNeverTriesForEver(ends: int): bool =
  ends > 5 implies not(startsAgain(ends))
```

### The window shows only pages of this Mac, and no link can dial

Pages of the program stay in the window. Links to the web and to mail open where the person always opens them. Everything else is ignored, above all a link that would dial a number: a call begins only through the program and its rules.

```quint
type LinkGoes = StaysInTheWindow | OpensOutside | GoesNowhere

pure def linkGoes(isPageOfThisMac: bool, isWebOrMail: bool): LinkGoes =
  if (isPageOfThisMac) StaysInTheWindow
  else if (isWebOrMail) OpensOutside
  else GoesNowhere

pure def lawWhatIsNoPageNoWebAndNoMailGoesNowhere(isPageOfThisMac: bool, isWebOrMail: bool): bool =
  linkGoes(isPageOfThisMac, isWebOrMail) == GoesNowhere iff not(isPageOfThisMac or isWebOrMail)
```

## Story: Get this Mac ready without Terminal

> As a person who never changed a setting like this, I want to be asked for one yes at a time, in plain words, and see each tick come by itself, so that I know what I allow and why.

### One step is open at a time

There are five steps: the iPhone shares its calls, the sound tool is there, Bluebox may speak, hear and hang up. The app opens the page of the system where the yes is given, and looks again every two seconds. A step can lose its tick again. A person may do this later and look around first.

```quint
type MacStep = IPhoneStep | SoundToolStep | SpeakingStep | HearingStep | HangingUpStep | MacIsReady

pure def macStep(iPhone: bool, soundTool: bool, speaking: bool, hearing: bool, hangingUp: bool): MacStep =
  if (not(iPhone)) IPhoneStep
  else if (not(soundTool)) SoundToolStep
  else if (not(speaking)) SpeakingStep
  else if (not(hearing)) HearingStep
  else if (not(hangingUp)) HangingUpStep
  else MacIsReady

pure def lawReadyMeansAllFive(iPhone: bool, soundTool: bool, speaking: bool, hearing: bool, hangingUp: bool): bool =
  macStep(iPhone, soundTool, speaking, hearing, hangingUp) == MacIsReady iff
    (iPhone and soundTool and speaking and hearing and hangingUp)
```

#### How the app sees each step

- The iPhone: Apple has no public way to read "Calls from iPhone". The app asks the part of macOS that makes calls, `TUCallCapabilities`. When a later macOS does not answer, the person says it themselves.
- The sound tool: the list of sound devices has "BlackHole 2ch".
- Speaking: macOS calls it "microphone". BlackHole is a device that also listens, so macOS may ask for this when Bluebox plays into it. Bluebox does not read the real microphone in a call.
- Hearing: macOS never says whether a program may record the sound of this Mac, and gives silence without a yes. So the app plays something too soft for an ear and lets the listener of the calls hear it. This happens only when the person presses the button or opens these steps again.
- Hanging up: BlueboxHelper itself says whether Accessibility is on.

### The app brings its own parts and keeps the yes that a person gave

The app puts its listener, its helper and its sound router into the data folder, where the program looks for them. macOS ties a yes to the exact helper it was given for, so a helper that is there and new enough stays. Only a missing, broken or older one is replaced.

```quint
pure val thereValues = Set(-1, 0, 1, 2, 3)
pure val broughtValues = Set(1, 2)

pure def helperIsReplaced(there: int, brought: int): bool =
  there < brought

pure def lawAHelperThatIsNewEnoughKeepsItsYes(there: int, brought: int): bool =
  there >= brought implies not(helperIsReplaced(there, brought))
```

#### Can macOS do it without BlackHole? Read on December 30, 2026

Hearing: yes, and Bluebox does. Speaking: not in a way Apple describes, so BlackHole 2ch is still needed.

- A process tap only takes sound out of a program. Apple's [sample](https://developer.apple.com/documentation/coreaudio/capturing-system-audio-with-core-audio-taps) uses it "as an input in a HAL aggregate device, just like a microphone", and says that a tap can be public, "visible to all users". In theory Bluebox could tap its own voice, put the tap into a public aggregate device and make that the microphone. Three things speak against relying on it. Apple says that the program which records from such a device needs the yes for recording system audio, and in a call that program is Apple's own `avconferenced`. macOS turns down other programs during a call, and nobody says whether a tap gets the sound before or after that. No source was found in which a call or a meeting used such a device. It was not tried here: it needs a yes on the screen and a real call. If a test shows that it works, the sound tool and its step can go.
- Apple does have a way to speak into another app's microphone, [microphone injection](https://developer.apple.com/documentation/avfaudio/avaudiosession/microphoneinjectionmode), from iOS 18.2 on. The header in Xcode 27.3 marks it as not available on macOS, and it is meant for people who speak with the help of a device.
- A microphone that other programs can choose needs a driver. Apple's word from [WWDC 2021](https://developer.apple.com/videos/play/wwdc2021/10190/): "If a virtual audio driver or device is all that is needed, the audio server plug-in driver model should continue to be used." Drivers with AudioDriverKit get no entitlement for this. Apple's [sample](https://developer.apple.com/documentation/coreaudio/creating-an-audio-server-driver-plug-in) is such a plug-in, installed in `/Library/Audio/Plug-Ins/HAL` with a restart.
- [BlackHole](https://github.com/ExistentialAudio/BlackHole) is GPL-3.0, and its makers ask for a license from every project that is not. So the app does not carry it and opens the maker's own page. The way out later is a small plug-in of our own, from Apple's sample or with [libASPL](https://github.com/gavv/libASPL) (MIT), signed by us and put in place by an installer that asks for the Mac's password once. It must have the second, hidden end that stays loud in a call, as BlackHole has.

#### What is missing until a stranger can download it

`apps/mac/scripts/build.sh` makes the app and a disk image without any key. On another Mac, macOS refuses to open them. The owner must sign with a Developer ID certificate, send the image to Apple for notarising and staple the answer. The three names `dev.bluebox.mac`, `dev.bluebox.helper` and `dev.bluebox.listener` must be final before the first signed copy, because macOS ties every yes to them. Not there yet: updates by themselves, and a build for Intel Macs, which needs an Intel Mac.
