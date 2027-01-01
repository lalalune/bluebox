# Getting Bluebox and Keeping It Fresh

How a stranger gets the Mac app, how it becomes newer by itself, and what happens when a version turns out bad. The programs for it are in `apps/mac/release`. What the app does is in [The Mac App](./index.md), its own microphone in [The Bluebox Sound](./sound.md).

## Story: Get Bluebox from the website and open it

> As a person who never heard of certificates, I want to press Download, pull the icon over and open it, so that my Mac trusts it and I never look for a way around a warning.

### Only a copy that Apple has looked at is offered

Every program inside carries the seal of Bluebox's maker with the time of the seal. Apple has looked at exactly this copy, and its answer is attached to the disk image. No program inside lets another program look into it or change it while it runs. After sealing, the parts were started once, because a seal can stop a part that ran before.

```quint
pure def mayBeOffered(hasOwnSeal: bool, hasApplesAnswer: bool, letsOthersIn: bool, startedSealed: bool): bool =
  hasOwnSeal and hasApplesAnswer and not(letsOthersIn) and startedSealed

pure def lawWithoutApplesAnswerNothingIsOffered(hasOwnSeal: bool, letsOthersIn: bool, startedSealed: bool): bool =
  not(mayBeOffered(hasOwnSeal, false, letsOthersIn, startedSealed))

pure def lawNoCopyThatLetsOthersInIsOffered(hasOwnSeal: bool, hasApplesAnswer: bool, startedSealed: bool): bool =
  not(mayBeOffered(hasOwnSeal, hasApplesAnswer, true, startedSealed))
```

### A yes of the person stays with the name and the maker

macOS remembers a yes, such as "may hang up calls", for a name and a maker. As long as both stay the same, a person is never asked again after an update. So the names in `apps/mac/release/settings.json` are final before the first sealed copy, and every later copy has the same maker. The certificate itself may change each year.

```quint
pure def keepsItsYes(sameName: bool, sameMaker: bool, sameCertificate: bool): bool =
  sameName and sameMaker

pure def lawANewCertificateCostsNoYes(sameCertificate: bool): bool =
  keepsItsYes(true, true, sameCertificate)
```

## Story: Stay fresh without thinking about it

> As a person who uses Bluebox now and then, I want it to become newer by itself while I am not looking, so that it always works and never gets in the way of a call.

### An update never goes in during a call

Bluebox looks for a newer version once a day and gets it quietly. To put it in, the app ends and starts again, and a call would end with it. So it waits while a call may be on the line, while the program does not say how the line is, and while a mission goes on, also between two places. After that it goes in when the person says so, or by itself when the window has been closed and the line quiet for ten minutes. Right before it ends, the app asks the program once more, by the rule for quitting in [The Mac App](./index.md).

```quint
type UpdateAnswer = GoesInNow | WaitsForTheCall | WaitsForAQuietMoment

pure val quietMinutesBeforeAnUpdate = 10
pure val quietMinutesValues = Set(0, 9, 10, 11)

pure def updateAnswer(lineIsQuiet: bool, missionGoesOn: bool, personSaidNow: bool, windowIsOpen: bool, quietMinutes: int): UpdateAnswer =
  if (not(lineIsQuiet) or missionGoesOn) WaitsForTheCall
  else if (personSaidNow) GoesInNow
  else if (not(windowIsOpen) and quietMinutes >= quietMinutesBeforeAnUpdate) GoesInNow
  else WaitsForAQuietMoment

pure def lawNoUpdateDuringACall(missionGoesOn: bool, personSaidNow: bool, windowIsOpen: bool, quietMinutes: int): bool =
  updateAnswer(false, missionGoesOn, personSaidNow, windowIsOpen, quietMinutes) == WaitsForTheCall

pure def lawNoUpdateBetweenTwoPlaces(lineIsQuiet: bool, personSaidNow: bool, windowIsOpen: bool, quietMinutes: int): bool =
  updateAnswer(lineIsQuiet, true, personSaidNow, windowIsOpen, quietMinutes) == WaitsForTheCall

pure def lawAnOpenWindowIsNotClosedByAnUpdate(quietMinutes: int): bool =
  updateAnswer(true, false, false, true, quietMinutes) == WaitsForAQuietMoment
```

### Going back means a newer number with the older program

Every build has a number that only grows, made from the moment it was built. The app never goes down to a smaller one. When a version is bad, it is taken off the list at once, so nobody else gets it. Then the good program is built again with a new number, and everybody who has the bad one gets that. For this a new version may add to the files in the data folder, but it never renames or removes what the version before it reads.

A new version goes first to the Macs of the makers, and to everybody only after that.

```quint
pure val installedValues = Set(0, 1, 2, 3)
pure val offeredValues = Set(0, 1, 2, 3)
pure val newestEverValues = Set(0, 1, 2, 3)

pure def afterLooking(installed: int, offered: int): int =
  if (offered > installed) offered else installed

pure def mayGetTheNumber(offered: int, newestEver: int): bool =
  offered > newestEver

pure def lawNobodyGoesDown(installed: int, offered: int): bool =
  afterLooking(installed, offered) >= installed

pure def lawANewNumberReachesEverybody(installed: int, offered: int, newestEver: int): bool =
  (mayGetTheNumber(offered, newestEver) and installed <= newestEver) implies afterLooking(installed, offered) == offered
```

### An older Bluebox keeps working with a newer service

The app and its program always come together. The hosted service is newer or older than they are. The service only adds to an address that a published app uses. What would break an app gets a new address, and the old one goes on for at least 90 days after an app without it was published. After that the old address answers with one sentence, "This Bluebox is too old. Open Bluebox and press Look for a newer one.", and every app since the first one shows the sentence of the service. When an app needs an address that the service does not have yet, the service is published first. So `release.mjs online` asks the live service for every address of every app of the last 90 days.

```quint
type Together = WorkTogether | SaysThatItIsTooOld | ServiceComesFirst

pure val daysAnOldAddressStays = 90
pure val daysSinceValues = Set(0, 89, 90, 91)

pure def together(serviceKnowsTheAddress: bool, wasPublishedBefore: bool, daysSince: int): Together =
  if (serviceKnowsTheAddress) WorkTogether
  else if (wasPublishedBefore and daysSince >= daysAnOldAddressStays) SaysThatItIsTooOld
  else ServiceComesFirst

pure def mayCloseTheAddress(daysSince: int): bool =
  daysSince >= daysAnOldAddressStays

pure def lawAnAppOfTheLastThreeMonthsIsNeverTooOld(serviceKnowsTheAddress: bool, wasPublishedBefore: bool, daysSince: int): bool =
  not(mayCloseTheAddress(daysSince)) implies together(serviceKnowsTheAddress, wasPublishedBefore, daysSince) != SaysThatItIsTooOld
```

## Story: Say what went wrong, only when I want to

> As a person whose calls are nobody's business, I want to see a report before anybody else does and send it myself, so that nothing about my calls leaves my Mac by accident.

### A report leaves this Mac only when the person sends it

When Bluebox stopped by itself, it asks once at the next start. The person sees the whole report and sends it from their own mail program, or does not. There is no switch that sends reports by itself, and nobody else's crash service is inside.

```quint
pure def reportLeaves(wasShown: bool, personSentIt: bool): bool =
  wasShown and personSentIt

pure def lawNothingLeavesByItself(wasShown: bool): bool =
  not(reportLeaves(wasShown, false))
```

### A report says where it stopped and nothing about a call

A report is built from a short list of allowed things: the version, the macOS, the kind of Mac, the day, the kind of the error and the places in the program. Everything else stays out, also when nobody knows what it is.

```quint
type ReportPart = VersionPart | MacPart | DayPart | KindOfErrorPart | PlaceInTheProgramPart | WordsOfTheErrorPart | FolderPart | NumberPart | NamePart | UnknownPart

pure val allowedParts = Set(VersionPart, MacPart, DayPart, KindOfErrorPart, PlaceInTheProgramPart)

pure def isInTheReport(part: ReportPart): bool =
  allowedParts.contains(part)

pure def lawNothingAboutACallAndNothingUnknownIsIn(part: ReportPart): bool =
  (part == WordsOfTheErrorPart or part == FolderPart or part == NumberPart or part == NamePart or part == UnknownPart) implies
    not(isInTheReport(part))
```

#### Why Sparkle and not an updater of our own. Read on December 31, 2026

[Sparkle](https://sparkle-project.org) 2.11.2 is free under the MIT license, and small parts inside have licenses of the same kind. It needs macOS 12. It checks two seals of ours, the one of the certificate and the one of an own key, before it unpacks anything, and it can demand a seal on the list of versions as well. It gets only what changed when it can, replaces the app in the Applications folder and waits as long as the app asks. An updater of our own would be about 300 lines, and a mistake in it could leave every copy without a way to a fix. So Bluebox takes Sparkle and brings only the rule when an update may go in.

The own key is made once with Sparkle's `generate_keys` and lives in the owner's keychain, with a copy in a password manager. When the key is lost, the certificate still allows a change to a new key, and the other way round, but never both in one update. When both are lost, nobody can be reached any more.

#### Where the download lies. Prices read on December 31, 2026

The disk image had 93 MB in the first trial. The website itself can't carry it, because Cloudflare allows 25 MB for a file of a site.

- Cloudflare R2 with the address `get.blueboxphone.com`: 10 GB stored and ten million downloads a month are free, the traffic is free, too. Ten versions are about 1 GB. More costs $0.0185 a GB and $0.36 a million downloads.
- GitHub releases: free, no limit on traffic, 2 GB a file, and the repository is public already.

R2 is the one, because the address of the list is built into every copy for ever, so it must be an address of our own. Behind it the place can change.

#### What Apple asks for. Read on December 31, 2026

- The certificate is called "Developer ID Application". It costs nothing on top of the membership of $99 a year. Only the Account Holder makes it.
- The authority that gave out older ones [ends on February 1, 2027](https://developer.apple.com/news/?id=w4atic4c). New ones come from "G2" and last one year. An app that was sealed with a time and seen by Apple goes on working after that. An installer package does not, which is one more reason for a disk image.
- Apple [looks at most copies within 5 minutes](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow), and takes 75 a day.
- The Node program from nodejs.org is sealed by its makers with the right "get-task-allow" and four more that weaken its guard. Apple [names that right as a reason to refuse](https://developer.apple.com/documentation/security/resolving-common-notarization-issues), with an exception for programs that load plug-ins, so nobody knows if it would pass. Inside Bluebox it would let any program on the Mac use the yes for the microphone. So it gets our seal, with the one right it needs to run JavaScript.
