# Bluebox Core

Bluebox Core composes the four formally verified domain models—[Voice](../voice/), [Policy](../policy/), [Call](../call/), and [Pairing](../pairing/)—and owns the generated core adapters mirrored into `packages/core/gen/`.

It also holds what the Mac program, the website and the hosted service share: [Plans and prices](./plans.md), [What stays at home](./home.md) and [Links](./link.md).

## Story: Align audio lease, local voice streaming, dialing policy, recording consent, and pairing tokens across core subsystems

> As a Bluebox package integrator, I want canonical cross-domain alignment rules over Voice engines, the rule for a call, Call modes and consent, and Pairing token status so every workspace package enforces one formally verified vocabulary.

### Cross-domain lease, streaming, policy, recording, and token laws hold unconditionally

Only `MacContinuity` calls require the CoreAudio route lease. Local streaming synthesis is provided by `EngineParadee`, `EngineKokoro`, and `EngineFluidAudio` (never `EngineCartesiaCloud`). A call on a real line (`MacContinuity` and `Carrier`) goes out if and only if `Policy::callGoesOut` lets it, while a `Rehearsal` calls nobody and needs nothing. Recording persistence requires both `recordRequested == true` and `ConsentGranted`. The longest [wait on hold](../call/hold.md) always leaves time to talk before the longest call is over. Only `TokenActive` pairing tokens with `expiresAt > clock` are usable. When a [wish](../call/errand.md) was stopped, it calls nobody else, whatever the last call brought. On a real line the AI sentence is what Bluebox [says first](../call/talk.md), whatever the setting for practice calls says. When a call goes quiet, Bluebox [asks whether they are still there](../call/quick.md) long before whoever talks next would count as a new person.

```quint
import voice as V from "../voice"
import policy as P from "../policy"
import call as C from "../call"
import pairing as Pa from "../pairing"
import call__hold as H from "../call/hold"
import errand as E from "../call/errand"
import talk as T from "../call/talk"
import quick as Q from "../call/quick"

pure val expiresAtValues = Set(1, 3, 5)
pure val clockValues = Set(1, 3, 5)
pure val chosenValues = Set(0, 1, 25, 90)
pure val placesLeftValues = Set(0, 1, 4)
pure val callsInADayValues = Set(0, 4, 5, 6)

pure def modeRequiresAudioLease(mode: C::CallMode): bool =
  C::modeUsesAudioLease(mode)

pure def voiceSupportsLocalStreaming(engine: V::VoiceEngineKind): bool =
  engine == V::EngineParadee or engine == V::EngineKokoro or engine == V::EngineFluidAudio

pure def liveDialAllowedByPolicy(
  startedBy: P::StartedBy,
  kind: P::NumberKind,
  saidNeverAgain: bool,
  callsInADay: int,
  taskKind: P::TaskKind,
  stopWasPressed: bool,
  asksFirst: bool,
  personSaidYes: bool,
  mode: C::CallMode
): bool =
  mode == C::Rehearsal or P::callGoesOut(startedBy, kind, saidNeverAgain, callsInADay, taskKind, stopWasPressed, asksFirst, personSaidYes)

pure def recordingAllowed(recordRequested: bool, consent: C::ConsentStatus): bool =
  C::recordingPermitted(recordRequested, consent)

pure def pairingTokenUsable(status: Pa::TokenStatus, expiresAt: int, clock: int): bool =
  status == Pa::TokenActive and expiresAt > clock

pure def wishGoesOn(isStopped: bool, gotIt: bool, wantsTheBest: bool, placesLeft: int): bool =
  E::afterACall(gotIt, wantsTheBest, isStopped, placesLeft) == E::CallTheNext

pure def lawAStopEndsTheWholeWish(gotIt: bool, wantsTheBest: bool, placesLeft: int): bool =
  not(wishGoesOn(true, gotIt, wantsTheBest, placesLeft))

pure def mayBeSaidFirst(mode: C::CallMode, isSwitchedOn: bool, words: T::SaidFirst): bool =
  words == T::TheAiSentence or not(C::saysItIsAnAi(mode, isSwitchedOn))

pure def lawOnARealLineTheAiSentenceIsFirst(mode: C::CallMode, isSwitchedOn: bool, words: T::SaidFirst): bool =
  (mode != C::Rehearsal and mayBeSaidFirst(mode, isSwitchedOn, words)) implies words == T::TheAiSentence

pure def lawTheyAreAskedBeforeTheyCountAsNew(owesAnAnswer: bool): bool =
  Q::quietMove(false, false, owesAnAnswer, false, H::quietSecondsOfANewPerson * 1000) != Q::KeepQuiet and
  Q::stillThereAfterMillis < H::quietSecondsOfANewPerson * 1000

pure def lawTheWaitLeavesTimeToTalk(chosen: int): bool =
  H::holdMinutes(chosen) + H::minutesKeptForTalking <= C::longestCallMinutes

pure def lawOnlyMacContinuityRequiresAudioLease(mode: C::CallMode): bool =
  modeRequiresAudioLease(mode) iff (mode == C::MacContinuity)

pure def lawCloudVoiceNeverSupportsLocalStreaming(engine: V::VoiceEngineKind): bool =
  engine == V::EngineCartesiaCloud implies not(voiceSupportsLocalStreaming(engine))

pure def lawNoRealLineOpensForACallThatMayNotGoOut(
  startedBy: P::StartedBy,
  kind: P::NumberKind,
  saidNeverAgain: bool,
  callsInADay: int,
  taskKind: P::TaskKind,
  stopWasPressed: bool,
  asksFirst: bool,
  personSaidYes: bool,
  mode: C::CallMode
): bool =
  (mode != C::Rehearsal and (saidNeverAgain or stopWasPressed or P::calledTooOften(callsInADay) or P::isRefused(taskKind) or not(P::mayEverBeCalled(kind)))) implies
    not(liveDialAllowedByPolicy(startedBy, kind, saidNeverAgain, callsInADay, taskKind, stopWasPressed, asksFirst, personSaidYes, mode))

pure def lawGoOpensARealLineWithoutAQuestion(personSaidYes: bool, mode: C::CallMode): bool =
  liveDialAllowedByPolicy(P::ThePerson, P::OrdinaryNumber, false, 0, P::OrdinaryTask, false, false, personSaidYes, mode)

pure def lawRecordingAllowedOnlyWithRequestAndConsent(recordRequested: bool, consent: C::ConsentStatus): bool =
  recordingAllowed(recordRequested, consent) iff (recordRequested and consent == C::ConsentGranted)

pure def lawRevokedOrExpiredPairingTokenNeverUsable(status: Pa::TokenStatus, expiresAt: int, clock: int): bool =
  (status != Pa::TokenActive or expiresAt <= clock) implies not(pairingTokenUsable(status, expiresAt, clock))
```
