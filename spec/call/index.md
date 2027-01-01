# Call Session, Audio Route Lease & Recording Consent

Bluebox manages outbound and rehearsal voice calls across `Rehearsal`, `MacContinuity`, and `Carrier` modes. Every call has a unique `callId` and `idempotencyKey`, at most one `MacContinuity` call may hold the exclusive CoreAudio route lease (`audioLeaseOwner`) at any time, in all data folders of the computer user together, recordings can be persisted only when requested and explicitly granted consent, live turns increase monotonically, and terminal calls remain terminal forever with no audio lease held.

## Story: Prepare calls idempotently and enforce an exclusive CoreAudio route lease

> As a Bluebox operator, I want calls deduplicated by call ID and idempotency key, and I want macOS Continuity calls to acquire an exclusive CoreAudio route lease while preventing two calls from colliding on the virtual microphone.

### Calls are uniquely indexed and at most one MacContinuity call holds the audio route lease

Preparing a call requires a fresh non-empty `callId` and `idempotencyKey`, initializes `recordingConsent` to `ConsentPending` when `recordRequested` is true or `ConsentNone` otherwise, and holds no audio route lease. Arming a `MacContinuity` call acquires `audioLeaseOwner` only when `audioLeaseOwner == ""`; `Rehearsal` and `Carrier` calls never acquire the CoreAudio lease. A call does not start while the microphone in use already is the virtual one, and what comes back after a call is a real microphone: the earlier one or, when that is gone, the built-in or any other real one. Starting a live `MacContinuity` call sets `needsHangup == true` so the lease cannot be released until hangup is confirmed. A call is running, and counts as active, only while it is `CallArming`, `CallArmed` or `CallLive`; a prepared call is a plan and never counts as active.

```quint
type CallMode = Rehearsal | MacContinuity | Carrier
type CallStatus = CallPrepared | CallArming | CallArmed | CallLive | CallCompleted | CallEnded | CallFailed | CallKilled
type ConsentStatus = ConsentNone | ConsentPending | ConsentGranted | ConsentDenied
type TurnSpeaker = TurnCaller | TurnAgent | TurnSystem

type CallSession = {
  callId: str,
  idempotencyKey: str,
  destination: str,
  voiceId: str,
  mode: CallMode,
  status: CallStatus,
  recordRequested: bool,
  recordingConsent: ConsentStatus,
  recordingSaved: bool,
  audioRouteLeased: bool,
  needsHangup: bool,
  turnCount: int
}

type CallState = {
  audioLeaseOwner: str,
  callIds: Set[str],
  idempotencyKeys: Set[str],
  calls: List[CallSession]
}

pure val initial: CallState = {
  audioLeaseOwner: "",
  callIds: Set(),
  idempotencyKeys: Set(),
  calls: List()
}

pure val emptyCall: CallSession = {
  callId: "",
  idempotencyKey: "",
  destination: "",
  voiceId: "",
  mode: Rehearsal,
  status: CallEnded,
  recordRequested: false,
  recordingConsent: ConsentNone,
  recordingSaved: false,
  audioRouteLeased: false,
  needsHangup: false,
  turnCount: 0
}

pure val callIdValues = Set("call-1", "call-2", "")
pure val idempotencyKeyValues = Set("idem-1", "idem-2", "")
pure val destinationValues = Set("+14155550101", "+442079460958", "")
pure val voiceIdValues = Set("af_heart", "am_puck", "")

pure def findCall(calls: List[CallSession], callId: str): CallSession =
  calls.select(c => c.callId == callId).nthOr(0, emptyCall)

pure def isTerminalCall(status: CallStatus): bool =
  status == CallCompleted or status == CallEnded or status == CallFailed or status == CallKilled

pure def isRunningCall(status: CallStatus): bool =
  status == CallArming or status == CallArmed or status == CallLive

pure def modeUsesAudioLease(mode: CallMode): bool =
  mode == MacContinuity

pure def recordingPermitted(recordRequested: bool, consent: ConsentStatus): bool =
  recordRequested and consent == ConsentGranted

pure def canPrepareCall(
  s: CallState,
  callId: str,
  idempotencyKey: str,
  destination: str,
  voiceId: str,
  mode: CallMode,
  recordRequested: bool
): bool =
  callId != "" and
  idempotencyKey != "" and
  destination != "" and
  voiceId != "" and
  not(s.callIds.contains(callId)) and
  not(s.idempotencyKeys.contains(idempotencyKey))

pure def prepareCall(
  s: CallState,
  callId: str,
  idempotencyKey: str,
  destination: str,
  voiceId: str,
  mode: CallMode,
  recordRequested: bool
): CallState =
  {
    ...s,
    callIds: s.callIds.union(Set(callId)),
    idempotencyKeys: s.idempotencyKeys.union(Set(idempotencyKey)),
    calls: s.calls.append({
      callId: callId,
      idempotencyKey: idempotencyKey,
      destination: destination,
      voiceId: voiceId,
      mode: mode,
      status: CallPrepared,
      recordRequested: recordRequested,
      recordingConsent: if (recordRequested) ConsentPending else ConsentNone,
      recordingSaved: false,
      audioRouteLeased: false,
      needsHangup: false,
      turnCount: 0
    })
  }

pure def canArmCall(s: CallState, callId: str): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  c.status == CallPrepared and
  (not(modeUsesAudioLease(c.mode)) or s.audioLeaseOwner == "")
}

pure def armCall(s: CallState, callId: str): CallState = {
  val c = findCall(s.calls, callId)
  val needsLease = modeUsesAudioLease(c.mode)
  {
    ...s,
    audioLeaseOwner: if (needsLease) callId else s.audioLeaseOwner,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) {
        ...row,
        status: CallArming,
        audioRouteLeased: needsLease
      } else row
    )
  }
}

pure def canMarkArmed(s: CallState, callId: str): bool =
  s.callIds.contains(callId) and findCall(s.calls, callId).status == CallArming

pure def markArmed(s: CallState, callId: str): CallState =
  {
    ...s,
    calls: s.calls.listMap(row => if (row.callId == callId) { ...row, status: CallArmed } else row)
  }

pure def canStartLive(s: CallState, callId: str): bool =
  s.callIds.contains(callId) and findCall(s.calls, callId).status == CallArmed

pure def startLive(s: CallState, callId: str): CallState =
  {
    ...s,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) {
        ...row,
        status: CallLive,
        needsHangup: modeUsesAudioLease(row.mode)
      } else row
    )
  }

pure def alwaysCallIdsAreUnique(s: CallState): bool =
  s.calls.every(c =>
    c.callId != "" and
    c.destination != "" and
    c.voiceId != "" and
    c.turnCount >= 0 and
    s.callIds.contains(c.callId) and
    s.calls.select(other => other.callId == c.callId).length() == 1
  ) and
  s.callIds.forall(id => s.calls.some(c => c.callId == id))

pure def alwaysIdempotencyKeysAreUnique(s: CallState): bool =
  s.calls.every(c =>
    c.idempotencyKey != "" and
    s.idempotencyKeys.contains(c.idempotencyKey) and
    s.calls.select(other => other.idempotencyKey == c.idempotencyKey).length() == 1
  )

pure def alwaysAudioLeaseExclusiveAndConsistent(s: CallState): bool =
  (s.audioLeaseOwner == "" or s.callIds.contains(s.audioLeaseOwner)) and
  s.calls.every(c =>
    (c.audioRouteLeased iff (s.audioLeaseOwner != "" and s.audioLeaseOwner == c.callId)) and
    (c.audioRouteLeased implies (c.mode == MacContinuity and not(isTerminalCall(c.status)) and c.status != CallPrepared)) and
    ((c.mode == MacContinuity and (c.status == CallArming or c.status == CallArmed or c.status == CallLive)) implies c.audioRouteLeased) and
    (c.needsHangup implies (c.mode == MacContinuity and c.status == CallLive and c.audioRouteLeased))
  )

pure def lawOnlyMacContinuityUsesAudioLease(mode: CallMode): bool =
  modeUsesAudioLease(mode) iff (mode == MacContinuity)
```

## Story: Gate recording persistence on consent and terminate or kill calls safely

> As a Bluebox operator, I want live turns counted monotonically, recordings persisted only after explicit recording consent is granted, and emergency stop (`killCall`) or normal termination to end every running phone call within one second, stop the voice, really hang up, and only then release audio leases, while keeping terminal calls frozen until I delete them.

### Recording requires explicit consent, turns never decrease, and terminal calls stay terminal without an audio lease

Turns append only to `CallLive` calls and increment `turnCount` strictly. Recording consent can be granted during a live call when pending, or denied/revoked on any non-terminal call (immediately clearing `recordingSaved`). `persistRecording` is enabled only when `recordRequested` is true and `recordingConsent == ConsentGranted`. Terminating a call (`completeCall`, `endCall`, `failCall`, `killCall`) requires `hangupConfirmed == true` whenever `needsHangup == true`, releases `audioLeaseOwner`, clears `audioRouteLeased` and `needsHangup`, and for `killCall` clears any unconsented recording and forces `CallKilled`. When a model or an agent ends a call with its answer, the other person hears the whole answer first, then Bluebox hangs up. `hangupConfirmed` is true only once the phone line is seen to be closed: on a Mac call that means that its End button was seen and is gone, or that Bluebox closed a Call banner that nobody had pressed. A missing End button alone never means that the line is closed. Bluebox always tries to hang up first; that a person closed the line by hand counts only when the person says so on this computer and Bluebox cannot see the line itself, and never when an agent claims it. Until then the call stays live, the microphone and sound stay away from it, and Bluebox says so and tries again. A call whose hang-up was never confirmed, or whose program is gone, stays on the list of calls that may still be on the line, and stop-all names it and reports no success, until a person clears it. Terminal calls never change status, turn count, or lease ownership. The one thing that can still happen to a call that has ended is that a person deletes it. Then its number, its task, its note and every word of it are gone from this computer. A call that is running, or that may still be on the line, cannot be deleted. The key that keeps one request from becoming two calls stays, so deleting a call never lets it be placed again.

```quint
pure def canAppendTurn(s: CallState, callId: str, speaker: TurnSpeaker): bool =
  s.callIds.contains(callId) and findCall(s.calls, callId).status == CallLive

pure def appendTurn(s: CallState, callId: str, speaker: TurnSpeaker): CallState =
  {
    ...s,
    calls: s.calls.listMap(row => if (row.callId == callId) { ...row, turnCount: row.turnCount + 1 } else row)
  }

pure def canGrantRecordingConsent(s: CallState, callId: str): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  c.status == CallLive and
  c.recordRequested and
  c.recordingConsent == ConsentPending
}

pure def grantRecordingConsent(s: CallState, callId: str): CallState =
  {
    ...s,
    calls: s.calls.listMap(row => if (row.callId == callId) { ...row, recordingConsent: ConsentGranted } else row)
  }

pure def canDenyRecordingConsent(s: CallState, callId: str): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  not(isTerminalCall(c.status)) and
  c.recordRequested and
  (c.recordingConsent == ConsentPending or c.recordingConsent == ConsentGranted)
}

pure def denyRecordingConsent(s: CallState, callId: str): CallState =
  {
    ...s,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) { ...row, recordingConsent: ConsentDenied, recordingSaved: false } else row
    )
  }

pure def canPersistRecording(s: CallState, callId: str): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  c.status == CallLive and
  recordingPermitted(c.recordRequested, c.recordingConsent) and
  not(c.recordingSaved)
}

pure def persistRecording(s: CallState, callId: str): CallState =
  {
    ...s,
    calls: s.calls.listMap(row => if (row.callId == callId) { ...row, recordingSaved: true } else row)
  }

pure def canCompleteCall(s: CallState, callId: str, hangupConfirmed: bool): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  c.status == CallLive and
  (not(c.needsHangup) or hangupConfirmed)
}

pure def completeCall(s: CallState, callId: str, hangupConfirmed: bool): CallState =
  {
    ...s,
    audioLeaseOwner: if (s.audioLeaseOwner == callId) "" else s.audioLeaseOwner,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) {
        ...row,
        status: CallCompleted,
        audioRouteLeased: false,
        needsHangup: false
      } else row
    )
  }

pure def canEndCall(s: CallState, callId: str, hangupConfirmed: bool): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  not(isTerminalCall(c.status)) and
  (not(c.needsHangup) or hangupConfirmed)
}

pure def endCall(s: CallState, callId: str, hangupConfirmed: bool): CallState =
  {
    ...s,
    audioLeaseOwner: if (s.audioLeaseOwner == callId) "" else s.audioLeaseOwner,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) {
        ...row,
        status: CallEnded,
        audioRouteLeased: false,
        needsHangup: false
      } else row
    )
  }

pure def canFailCall(s: CallState, callId: str, hangupConfirmed: bool): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  (c.status == CallArming or c.status == CallArmed or c.status == CallLive) and
  (not(c.needsHangup) or hangupConfirmed)
}

pure def failCall(s: CallState, callId: str, hangupConfirmed: bool): CallState =
  {
    ...s,
    audioLeaseOwner: if (s.audioLeaseOwner == callId) "" else s.audioLeaseOwner,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) {
        ...row,
        status: CallFailed,
        audioRouteLeased: false,
        needsHangup: false
      } else row
    )
  }

pure def canKillCall(s: CallState, callId: str, hangupConfirmed: bool): bool = {
  val c = findCall(s.calls, callId)
  s.callIds.contains(callId) and
  not(isTerminalCall(c.status)) and
  (not(c.needsHangup) or hangupConfirmed)
}

pure def killCall(s: CallState, callId: str, hangupConfirmed: bool): CallState =
  {
    ...s,
    audioLeaseOwner: if (s.audioLeaseOwner == callId) "" else s.audioLeaseOwner,
    calls: s.calls.listMap(row =>
      if (row.callId == callId) {
        ...row,
        status: CallKilled,
        audioRouteLeased: false,
        needsHangup: false,
        recordingConsent: if (row.recordRequested and row.recordingConsent == ConsentPending) ConsentDenied else row.recordingConsent,
        recordingSaved: if (recordingPermitted(row.recordRequested, row.recordingConsent)) row.recordingSaved else false
      } else row
    )
  }

pure def canForgetCall(s: CallState, callId: str): bool =
  s.callIds.contains(callId) and isTerminalCall(findCall(s.calls, callId).status)

pure def forgetCall(s: CallState, callId: str): CallState =
  {
    ...s,
    callIds: s.callIds.exclude(Set(callId)),
    calls: s.calls.select(row => row.callId != callId)
  }

pure def alwaysRecordingRequiresExplicitConsent(s: CallState): bool =
  s.calls.every(c =>
    (not(c.recordRequested) implies (c.recordingConsent == ConsentNone and not(c.recordingSaved))) and
    (c.recordingSaved implies recordingPermitted(c.recordRequested, c.recordingConsent))
  )

pure def callTransitionMonotonic(beforeCall: CallSession, afterCall: CallSession): bool =
  afterCall.turnCount >= beforeCall.turnCount and
  (isTerminalCall(beforeCall.status) implies (
    afterCall.status == beforeCall.status and
    not(afterCall.audioRouteLeased) and
    afterCall.turnCount == beforeCall.turnCount
  ))

pure def wasForgotten(via: str, beforeCall: CallSession, after: CallState): bool =
  via == "forgetCall" and isTerminalCall(beforeCall.status) and not(after.callIds.contains(beforeCall.callId))

pure def stepTerminalCallsFrozenAndTurnsMonotonic(before: CallState, via: str, after: CallState): bool =
  before.calls.every(b => wasForgotten(via, b, after) or callTransitionMonotonic(b, findCall(after.calls, b.callId)))

pure def lawRecordingRequiresRequestAndGrantedConsent(recordRequested: bool, consent: ConsentStatus): bool =
  recordingPermitted(recordRequested, consent) iff (recordRequested and consent == ConsentGranted)

pure def lawUnconsentedRecordingNeverPermitted(recordRequested: bool): bool =
  not(recordingPermitted(recordRequested, ConsentNone)) and
  not(recordingPermitted(recordRequested, ConsentPending)) and
  not(recordingPermitted(recordRequested, ConsentDenied))

pure def sometimesMacContinuityCompletedWithConsentedRecording(s: CallState): bool =
  s.audioLeaseOwner == "" and
  s.calls.some(c => c.mode == MacContinuity and c.status == CallCompleted and c.recordingSaved and c.turnCount >= 1)

pure def sometimesKillCallReleasesLease(s: CallState): bool =
  s.audioLeaseOwner == "" and
  s.calls.some(c => c.mode == MacContinuity and c.status == CallKilled and not(c.recordingSaved) and not(c.audioRouteLeased))

pure def sometimesRehearsalCompletedWithoutLease(s: CallState): bool =
  s.calls.some(c => c.mode == Rehearsal and c.status == CallCompleted and not(c.audioRouteLeased))

pure def sometimesAnEndedCallIsForgotten(s: CallState): bool =
  s.calls.length() == 0 and s.idempotencyKeys.contains("idem-1")

pure val eval_witness_sometimesMacContinuityCompletedWithConsentedRecording = (
  ("prepareCall", "call-1", "idem-1", "+14155550101", "af_heart", MacContinuity, true),
  ("armCall", "call-1"),
  ("markArmed", "call-1"),
  ("startLive", "call-1"),
  ("appendTurn", "call-1", TurnSystem),
  ("grantRecordingConsent", "call-1"),
  ("persistRecording", "call-1"),
  ("completeCall", "call-1", true)
)

pure val eval_witness_sometimesKillCallReleasesLease = (
  ("prepareCall", "call-1", "idem-1", "+14155550101", "af_heart", MacContinuity, true),
  ("armCall", "call-1"),
  ("markArmed", "call-1"),
  ("startLive", "call-1"),
  ("killCall", "call-1", true)
)

pure val eval_witness_sometimesRehearsalCompletedWithoutLease = (
  ("prepareCall", "call-1", "idem-1", "+14155550101", "af_heart", Rehearsal, false),
  ("armCall", "call-1"),
  ("markArmed", "call-1"),
  ("startLive", "call-1"),
  ("completeCall", "call-1", false)
)

pure val eval_witness_sometimesAnEndedCallIsForgotten = (
  ("prepareCall", "call-1", "idem-1", "+14155550101", "af_heart", Rehearsal, false),
  ("endCall", "call-1", false),
  ("forgetCall", "call-1")
)
```

### No call on a real line lasts longer than 30 minutes, whichever way it was placed

Every call that can reach a real phone has the same longest length: over this Mac, over a phone account and over the media stream of a phone company. The time counts from the moment Bluebox starts to call or the phone company connects. When it is over, Bluebox says a goodbye that names the reason, or nothing when the AI sentence was never said, and hangs up as soon as that was heard, at most 45 seconds later. The call counts as over only when the hang-up is confirmed, like every other call. A stop still works during the goodbye.

```quint
pure val longestCallMinutes = 30

pure val callSecondsValues = Set(0, 1, 1799, 1800, 1801, 86400)
pure val laterSecondsValues = Set(0, 1799, 1800, 86400)

pure def callIsTooLong(callSeconds: int): bool =
  callSeconds >= longestCallMinutes * 60

pure def lawACallThatIsTooLongStaysTooLong(callSeconds: int, laterSeconds: int): bool =
  (callIsTooLong(callSeconds) and laterSeconds >= callSeconds) implies callIsTooLong(laterSeconds)

pure def lawACallHasItsWholeTime(callSeconds: int): bool =
  callSeconds < longestCallMinutes * 60 implies not(callIsTooLong(callSeconds))
```

### Nobody on a real line is left in silence when the hosted service stops answering

Before a call goes out, Bluebox has its opening, its goodbyes and its short answers ready as sound in the voice of the call, and has checked that the voice, the ears and the brain answer. If any of that fails, nobody is called and nobody is asked for a yes. When a turn fails in passing, the other person hears a short request to say it again. When it fails twice in a row, or the hosted service refuses because the money has run out, the key was removed or the service is closed, the other person hears a short goodbye, and Bluebox hangs up and writes down why. Words that come while an answer is still being made belong to the next answer, see [Who talks when](./talk.md), and only that one counts then. An answer that takes longer than two seconds is announced with "One moment, please", and during a call Bluebox waits three and a half seconds for a sign of the service, not longer. These words were fetched before the call, so they need no money and no connection, and they do not tell the other person the reason.

```quint
type TurnEnd = TurnAnswered | TurnFailed | TurnRefused
type NextWords = OwnWords | AskAgain | SayGoodbye

pure val secondsUntilAMoment = 2
pure val failedBeforeValues = Set(0, 1, 2)

pure def wordsAfterTurn(end: TurnEnd, failedBefore: int): NextWords =
  if (end == TurnAnswered) OwnWords
  else if (end == TurnRefused or failedBefore >= 1) SayGoodbye
  else AskAgain

pure def lawNobodyIsLeftInSilence(end: TurnEnd, failedBefore: int): bool =
  (wordsAfterTurn(end, failedBefore) == OwnWords) iff (end == TurnAnswered)

pure def lawARefusalEndsTheCallAtOnce(failedBefore: int): bool =
  wordsAfterTurn(TurnRefused, failedBefore) == SayGoodbye

pure def lawASecondFailureInARowEndsTheCall(failedBefore: int): bool =
  failedBefore >= 1 implies (wordsAfterTurn(TurnFailed, failedBefore) == SayGoodbye)
```

## Story: Hear at once who calls and why, and read in one sentence what came out

> As somebody who lets Bluebox call for me, I want the other side to hear at once that an AI calls, for whom, and what I want, and I want to read one plain sentence about what came out, so that nobody is fooled, no call is lost at the start, and I do not have to read the whole talk.

### Every real call says first that it is an AI and for whom it calls, and no setting takes that away

"Hi, I'm an AI, calling for Dave." Bluebox itself puts this sentence together and says it, never the brain, on every call that can reach a real phone. The setting for the AI sentence counts for practice calls only. The name has 1 to 40 letters. Bluebox asks for it once and keeps it on this computer, and without a name nobody is called. Somebody who calls in over a phone company also hears first that they talk with an AI.

When the other side asks later whether this is a robot or a real person, Bluebox answers that itself too: it is an AI, calling for Dave. A sentence in which the brain says that it is a person, or that it is no AI, is never spoken. Bluebox keeps no recording, so it never asks whether recording is okay, and when the brain wants to ask that, the question is not spoken either.

```quint
pure val longestCallerName = 40
pure val nameLettersValues = Set(0, 1, 40, 41)

pure def saysItIsAnAi(mode: CallMode, isSwitchedOn: bool): bool =
  mode != Rehearsal or isSwitchedOn

pure def callerNameFits(nameLetters: int): bool =
  nameLetters >= 1 and nameLetters <= longestCallerName

pure def lawNoSettingHidesTheAiOnARealCall(mode: CallMode, isSwitchedOn: bool): bool =
  mode != Rehearsal implies saysItIsAnAi(mode, isSwitchedOn)

pure def lawAnEmptyNameNeverFits(nameLetters: int): bool =
  nameLetters <= 0 implies not(callerNameFits(nameLetters))
```

### The first words come after a hello or two quiet seconds, once and in one breath

Bluebox says nothing while the phone rings and nothing while the other side talks. When they have said something and stop, even if it was only a short "hello?", it begins at once. When nobody says anything for two seconds after the call was picked up, it begins by itself. Over the Mac the sound of a call comes about two seconds after somebody picked up, and their first hello is lost. So there one more quiet second is enough. Then it says the AI sentence and the question in one piece: "Hi, I'm an AI, calling for Dave. Do you have a table for four on Friday at seven?" The brain wrote the question from the task before anybody was called, and the sound of the whole opening was fetched before the call went out, so there is no "Hi," and then silence. A "hello?" while it speaks does not stop it, and nothing of it is said twice. What they said before the opening is answered by the opening. A recording, a menu and music are not somebody who said hello, see [On hold](./hold.md). In which order everything else is said stands in [Who talks when](./talk.md).

```quint
type FirstMove = KeepListening | SayTheOpening

pure val quietSecondsBeforeTheOpening = 2
pure val quietSecondsValues = Set(0, 1, 2, 3, 24)

pure def quietSecondsAtFirst(mode: CallMode): int =
  if (mode == MacContinuity) 1 else 0

pure def firstMove(isPickedUp: bool, theyTalk: bool, theyHaveTalked: bool, quietSeconds: int): FirstMove =
  if (not(isPickedUp) or theyTalk) KeepListening
  else if (theyHaveTalked or quietSeconds >= quietSecondsBeforeTheOpening) SayTheOpening
  else KeepListening

pure def lawEveryCallLeavesTimeForAHello(mode: CallMode): bool =
  quietSecondsAtFirst(mode) >= 0 and quietSecondsAtFirst(mode) < quietSecondsBeforeTheOpening

pure def lawNothingIsSaidWhileItRings(theyTalk: bool, theyHaveTalked: bool, quietSeconds: int): bool =
  firstMove(false, theyTalk, theyHaveTalked, quietSeconds) == KeepListening

pure def lawTheirHelloIsNotTalkedOver(isPickedUp: bool, theyHaveTalked: bool, quietSeconds: int): bool =
  firstMove(isPickedUp, true, theyHaveTalked, quietSeconds) == KeepListening

pure def lawAHelloIsAnsweredAtOnce(quietSeconds: int): bool =
  firstMove(true, false, true, quietSeconds) == SayTheOpening

pure def lawNobodyWaitsOnAQuietLine(quietSeconds: int): bool =
  quietSeconds >= quietSecondsBeforeTheOpening implies firstMove(true, false, false, quietSeconds) == SayTheOpening
```

### One plain sentence says what came out, only from what was said and only after the line is closed

When a call is over and its line is closed, the brain reads what was said and writes one short sentence for the person: "Friday at 7:30, table for four." It never holds up the hang-up, and when no sentence comes, the call is over all the same and the exact words are there. Each note has one of four endings: got it, they said no, nobody could say, nobody picked up. "Got it" and "they said no" need words of the other side that prove them. Bluebox looks these words up in the written call itself, and also checks that every number in the sentence was really said or stands in the task. When the proof is missing, the ending is "nobody could say". When nobody on the other side said a word, the brain is not asked at all. When only a [recording](./hold.md) answered, the note repeats what it said.

```quint
type CallEnding = GotIt | TheySaidNo | NobodyCouldSay | NobodyPickedUp

pure def callEnding(somebodySpoke: bool, brainSays: CallEnding, isProved: bool): CallEnding =
  if (not(somebodySpoke) or brainSays == NobodyPickedUp) NobodyPickedUp
  else if (isProved) brainSays
  else NobodyCouldSay

pure def mayWriteTheNote(status: CallStatus, maybeOnTheLine: bool): bool =
  isTerminalCall(status) and not(maybeOnTheLine)

pure def lawNothingIsGotWithoutTheirOwnWords(somebodySpoke: bool, brainSays: CallEnding): bool =
  callEnding(somebodySpoke, brainSays, false) != GotIt and callEnding(somebodySpoke, brainSays, false) != TheySaidNo

pure def lawSilenceIsNotANo(brainSays: CallEnding, isProved: bool): bool =
  callEnding(false, brainSays, isProved) == NobodyPickedUp

pure def lawTheNoteComesAfterTheHangUp(status: CallStatus, maybeOnTheLine: bool): bool =
  mayWriteTheNote(status, maybeOnTheLine) implies (isTerminalCall(status) and not(maybeOnTheLine))
```

### The Call window of the Mac is pressed only for the number of this call, and waits no longer than a minute

macOS asks in a small window of its own before the iPhone calls. Bluebox reads the number in that window and presses Call only when it is the number of this call. Only the digits count, and it does not matter in which language the window is. A window for another number, or one that shows no number, is never pressed, and Bluebox says so. When the window does not come, or cannot be pressed, Bluebox tells the person in one sentence what to do. When nobody has pressed Call a minute after the call was handed over, Bluebox takes its window away, ends the call like every other one and gives the microphone back. A window for another number stays where it is. While the window waits, nothing is asked of the hosted service, so the waiting costs nothing.

```quint
type CallWindow = NoCallWindow | WindowOfThisCall | WindowOfAnotherNumber | WindowWithoutANumber
type WindowMove = PressCall | AskThePerson | TakeItAway

pure val secondsForTheCallWindow = 60
pure val waitedSecondsValues = Set(0, 1, 59, 60, 480)

pure def windowMove(window: CallWindow, canBePressed: bool, waitedSeconds: int): WindowMove =
  if (waitedSeconds >= secondsForTheCallWindow) TakeItAway
  else if (window == WindowOfThisCall and canBePressed) PressCall
  else AskThePerson

pure def lawOnlyTheNumberOfThisCallIsPressed(window: CallWindow, canBePressed: bool, waitedSeconds: int): bool =
  windowMove(window, canBePressed, waitedSeconds) == PressCall implies window == WindowOfThisCall

pure def lawAForgottenWindowEndsTheCall(window: CallWindow, canBePressed: bool, waitedSeconds: int): bool =
  waitedSeconds >= secondsForTheCallWindow implies windowMove(window, canBePressed, waitedSeconds) == TakeItAway

pure def lawAWindowHasItsWholeMinute(window: CallWindow, canBePressed: bool, waitedSeconds: int): bool =
  waitedSeconds < secondsForTheCallWindow implies windowMove(window, canBePressed, waitedSeconds) != TakeItAway
```

### An iPhone that the Mac cannot reach is named, and never counts as somebody who did not pick up

A call over the Mac goes through the person's iPhone. When the Mac cannot hand the call over at all, or its call window is gone again after less than four seconds without the sound of a call, nobody was called, and Bluebox says that the iPhone could not be reached. No phone rings that short. When for 45 seconds there was no Call banner, no End button and no sound of a call, Bluebox stops trying and says the same. A missing End button still proves nothing about the line, so in that last case the person is asked to look at the iPhone, as always.

```quint
pure val shortestRingSeconds = 4
pure val secondsWithoutASign = 45
pure val shownSecondsValues = Set(0, 3, 4, 45)

pure def iPhoneWasReached(wasHandedOver: bool, heardTheCall: bool, shownSeconds: int): bool =
  wasHandedOver and (heardTheCall or shownSeconds >= shortestRingSeconds)

pure def lawACallThatWasHeardReachedTheIPhone(shownSeconds: int): bool =
  iPhoneWasReached(true, true, shownSeconds)

pure def lawACallThatWasNeverHandedOverCalledNobody(heardTheCall: bool, shownSeconds: int): bool =
  not(iPhoneWasReached(false, heardTheCall, shownSeconds))
```
