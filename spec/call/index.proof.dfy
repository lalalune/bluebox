lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma CallIdsBridge(s: CallState)
  ensures alwaysCallIdsAreUnique(s) <==>
    ((forall c :: c in s.calls ==>
        c.callId != "" && c.destination != "" && c.voiceId != "" &&
        c.turnCount >= 0 &&
        c.callId in s.callIds &&
        |ProofLib.Filter((other: CallSession) => (other.callId == c.callId), s.calls)| == 1) &&
     (forall id :: id in s.callIds ==> exists c :: c in s.calls && c.callId == id))
{}

lemma IdemKeysBridge(s: CallState)
  ensures alwaysIdempotencyKeysAreUnique(s) <==>
    (forall c :: c in s.calls ==>
        c.idempotencyKey != "" &&
        c.idempotencyKey in s.idempotencyKeys &&
        |ProofLib.Filter((other: CallSession) => (other.idempotencyKey == c.idempotencyKey), s.calls)| == 1)
{}

lemma FindCallBridge(calls: seq<CallSession>, callId: string)
  ensures findCall(calls, callId) ==
    (if (0 < |ProofLib.Filter((c: CallSession) => (c.callId == callId), calls)|) then ProofLib.Filter((c: CallSession) => (c.callId == callId), calls)[0] else emptyCall)
{}

lemma FindCallAt(calls: seq<CallSession>, target: CallSession)
  requires target in calls
  requires |ProofLib.Filter((other: CallSession) => (other.callId == target.callId), calls)| == 1
  ensures findCall(calls, target.callId) == target
{
  FindCallBridge(calls, target.callId);
  var p := (c: CallSession) => (c.callId == target.callId);
  var q := (other: CallSession) => (other.callId == target.callId);
  ProofLib.FilterSamePredicate(p, q, calls);
  var f := ProofLib.Filter(p, calls);
  ProofLib.FilterMember(p, calls, target);
  assert target in f;
  assert |f| == 1;
  assert f[0] == target;
}

lemma AllCallsFindSelf(s: CallState)
  requires alwaysCallIdsAreUnique(s)
  ensures forall c :: c in s.calls ==> findCall(s.calls, c.callId) == c
{
  CallIdsBridge(s);
  forall c | c in s.calls
    ensures findCall(s.calls, c.callId) == c
  {
    FindCallAt(s.calls, c);
  }
}

lemma MapPreservesCallIds(s: CallState, after: CallState)
  requires alwaysCallIdsAreUnique(s)
  requires after.callIds == s.callIds
  requires |after.calls| == |s.calls|
  requires forall i :: 0 <= i < |s.calls| ==>
    after.calls[i].callId == s.calls[i].callId &&
    after.calls[i].destination == s.calls[i].destination &&
    after.calls[i].voiceId == s.calls[i].voiceId &&
    after.calls[i].turnCount >= s.calls[i].turnCount
  ensures alwaysCallIdsAreUnique(after)
  ensures forall i :: 0 <= i < |s.calls| ==> findCall(after.calls, s.calls[i].callId) == after.calls[i]
{
  CallIdsBridge(s);
  CallIdsBridge(after);
  forall i | 0 <= i < |s.calls|
    ensures |ProofLib.Filter((other: CallSession) => (other.callId == after.calls[i].callId), after.calls)| == 1
    ensures findCall(after.calls, s.calls[i].callId) == after.calls[i]
  {
    var p := (other: CallSession) => (other.callId == s.calls[i].callId);
    assert s.calls[i] in s.calls;
    ProofLib.FilterLengthPointwise(p, p, s.calls, after.calls);
    FindCallAt(after.calls, after.calls[i]);
  }
  forall id | id in after.callIds
    ensures exists c :: c in after.calls && c.callId == id
  {
    var orig :| orig in s.calls && orig.callId == id;
    var i :| 0 <= i < |s.calls| && s.calls[i] == orig;
    assert after.calls[i] in after.calls && after.calls[i].callId == id;
  }
}

lemma MapPreservesIdemKeys(s: CallState, after: CallState)
  requires alwaysIdempotencyKeysAreUnique(s)
  requires after.idempotencyKeys == s.idempotencyKeys
  requires |after.calls| == |s.calls|
  requires forall i :: 0 <= i < |s.calls| ==> after.calls[i].idempotencyKey == s.calls[i].idempotencyKey
  ensures alwaysIdempotencyKeysAreUnique(after)
{
  IdemKeysBridge(s);
  IdemKeysBridge(after);
  forall i | 0 <= i < |s.calls|
    ensures |ProofLib.Filter((other: CallSession) => (other.idempotencyKey == after.calls[i].idempotencyKey), after.calls)| == 1
  {
    var p := (other: CallSession) => (other.idempotencyKey == s.calls[i].idempotencyKey);
    assert s.calls[i] in s.calls;
    ProofLib.FilterLengthPointwise(p, p, s.calls, after.calls);
  }
}

lemma AppendCallPreservesIds(s: CallState, after: CallState, added: CallSession)
  requires alwaysCallIdsAreUnique(s)
  requires added.callId != "" && added.destination != "" && added.voiceId != "" && added.turnCount >= 0
  requires !(added.callId in s.callIds)
  requires after.callIds == s.callIds + ProofLib.Filter((set_x: string) => !((set_x in s.callIds)), [added.callId])
  requires after.calls == s.calls + [added]
  ensures alwaysCallIdsAreUnique(after)
  ensures forall c :: c in s.calls ==> findCall(after.calls, c.callId) == c
{
  CallIdsBridge(s);
  CallIdsBridge(after);
  AddOneStr(s.callIds, added.callId);
  forall c | c in after.calls
    ensures |ProofLib.Filter((other: CallSession) => (other.callId == c.callId), after.calls)| == 1
  {
    var p := (other: CallSession) => (other.callId == c.callId);
    ProofLib.FilterAppend(p, s.calls, added);
    if c == added {
      ProofLib.FilterNone(p, s.calls);
    } else {
      assert c in s.calls;
      assert c.callId != added.callId;
    }
  }
  forall c | c in s.calls
    ensures findCall(after.calls, c.callId) == c
  {
    FindCallAt(after.calls, c);
  }
}

lemma AppendCallPreservesIdemKeys(s: CallState, after: CallState, added: CallSession)
  requires alwaysIdempotencyKeysAreUnique(s)
  requires added.idempotencyKey != "" && !(added.idempotencyKey in s.idempotencyKeys)
  requires after.idempotencyKeys == s.idempotencyKeys + ProofLib.Filter((set_x: string) => !((set_x in s.idempotencyKeys)), [added.idempotencyKey])
  requires after.calls == s.calls + [added]
  ensures alwaysIdempotencyKeysAreUnique(after)
{
  IdemKeysBridge(s);
  IdemKeysBridge(after);
  AddOneStr(s.idempotencyKeys, added.idempotencyKey);
  forall c | c in after.calls
    ensures |ProofLib.Filter((other: CallSession) => (other.idempotencyKey == c.idempotencyKey), after.calls)| == 1
  {
    var p := (other: CallSession) => (other.idempotencyKey == c.idempotencyKey);
    ProofLib.FilterAppend(p, s.calls, added);
    if c == added {
      ProofLib.FilterNone(p, s.calls);
    } else {
      assert c in s.calls;
      assert c.idempotencyKey != added.idempotencyKey;
    }
  }
}

lemma prepareCall_ensures(s: CallState, callId: string, idempotencyKey: string, destination: string, voiceId: string, mode: CallMode, recordRequested: bool)
  ensures (inv(s) ==> canPrepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested) ==> alwaysCallIdsAreUnique(prepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested)))
  ensures (inv(s) ==> canPrepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested) ==> alwaysIdempotencyKeysAreUnique(prepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested)))
  ensures (inv(s) ==> canPrepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested) ==> alwaysAudioLeaseExclusiveAndConsistent(prepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested)))
  ensures (inv(s) ==> canPrepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested) ==> alwaysRecordingRequiresExplicitConsent(prepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested)))
  ensures (inv(s) ==> canPrepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "prepareCall", prepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested)))
{
  if inv(s) && canPrepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested) {
    var after := prepareCall(s, callId, idempotencyKey, destination, voiceId, mode, recordRequested);
    var consent := if recordRequested then ConsentStatus.ConsentPending else ConsentStatus.ConsentNone;
    var added := CallSession(callId, idempotencyKey, destination, voiceId, mode, CallStatus.CallPrepared, recordRequested, consent, false, false, false, 0);
    assert after.callIds == s.callIds + ProofLib.Filter((set_x: string) => !((set_x in s.callIds)), [callId]);
    assert after.idempotencyKeys == s.idempotencyKeys + ProofLib.Filter((set_x: string) => !((set_x in s.idempotencyKeys)), [idempotencyKey]);
    AppendCallPreservesIds(s, after, added);
    AppendCallPreservesIdemKeys(s, after, added);
  }
}

lemma armCall_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canArmCall(s, callId) ==> alwaysCallIdsAreUnique(armCall(s, callId)))
  ensures (inv(s) ==> canArmCall(s, callId) ==> alwaysIdempotencyKeysAreUnique(armCall(s, callId)))
  ensures (inv(s) ==> canArmCall(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(armCall(s, callId)))
  ensures (inv(s) ==> canArmCall(s, callId) ==> alwaysRecordingRequiresExplicitConsent(armCall(s, callId)))
  ensures (inv(s) ==> canArmCall(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "armCall", armCall(s, callId)))
{
  if inv(s) && canArmCall(s, callId) {
    AllCallsFindSelf(s);
    var after := armCall(s, callId);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma markArmed_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canMarkArmed(s, callId) ==> alwaysCallIdsAreUnique(markArmed(s, callId)))
  ensures (inv(s) ==> canMarkArmed(s, callId) ==> alwaysIdempotencyKeysAreUnique(markArmed(s, callId)))
  ensures (inv(s) ==> canMarkArmed(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(markArmed(s, callId)))
  ensures (inv(s) ==> canMarkArmed(s, callId) ==> alwaysRecordingRequiresExplicitConsent(markArmed(s, callId)))
  ensures (inv(s) ==> canMarkArmed(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "markArmed", markArmed(s, callId)))
{
  if inv(s) && canMarkArmed(s, callId) {
    AllCallsFindSelf(s);
    var after := markArmed(s, callId);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma startLive_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canStartLive(s, callId) ==> alwaysCallIdsAreUnique(startLive(s, callId)))
  ensures (inv(s) ==> canStartLive(s, callId) ==> alwaysIdempotencyKeysAreUnique(startLive(s, callId)))
  ensures (inv(s) ==> canStartLive(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(startLive(s, callId)))
  ensures (inv(s) ==> canStartLive(s, callId) ==> alwaysRecordingRequiresExplicitConsent(startLive(s, callId)))
  ensures (inv(s) ==> canStartLive(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "startLive", startLive(s, callId)))
{
  if inv(s) && canStartLive(s, callId) {
    AllCallsFindSelf(s);
    var after := startLive(s, callId);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma appendTurn_ensures(s: CallState, callId: string, speaker: TurnSpeaker)
  ensures (inv(s) ==> canAppendTurn(s, callId, speaker) ==> alwaysCallIdsAreUnique(appendTurn(s, callId, speaker)))
  ensures (inv(s) ==> canAppendTurn(s, callId, speaker) ==> alwaysIdempotencyKeysAreUnique(appendTurn(s, callId, speaker)))
  ensures (inv(s) ==> canAppendTurn(s, callId, speaker) ==> alwaysAudioLeaseExclusiveAndConsistent(appendTurn(s, callId, speaker)))
  ensures (inv(s) ==> canAppendTurn(s, callId, speaker) ==> alwaysRecordingRequiresExplicitConsent(appendTurn(s, callId, speaker)))
  ensures (inv(s) ==> canAppendTurn(s, callId, speaker) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "appendTurn", appendTurn(s, callId, speaker)))
{
  if inv(s) && canAppendTurn(s, callId, speaker) {
    AllCallsFindSelf(s);
    var after := appendTurn(s, callId, speaker);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma grantRecordingConsent_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canGrantRecordingConsent(s, callId) ==> alwaysCallIdsAreUnique(grantRecordingConsent(s, callId)))
  ensures (inv(s) ==> canGrantRecordingConsent(s, callId) ==> alwaysIdempotencyKeysAreUnique(grantRecordingConsent(s, callId)))
  ensures (inv(s) ==> canGrantRecordingConsent(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(grantRecordingConsent(s, callId)))
  ensures (inv(s) ==> canGrantRecordingConsent(s, callId) ==> alwaysRecordingRequiresExplicitConsent(grantRecordingConsent(s, callId)))
  ensures (inv(s) ==> canGrantRecordingConsent(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "grantRecordingConsent", grantRecordingConsent(s, callId)))
{
  if inv(s) && canGrantRecordingConsent(s, callId) {
    AllCallsFindSelf(s);
    var after := grantRecordingConsent(s, callId);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma denyRecordingConsent_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canDenyRecordingConsent(s, callId) ==> alwaysCallIdsAreUnique(denyRecordingConsent(s, callId)))
  ensures (inv(s) ==> canDenyRecordingConsent(s, callId) ==> alwaysIdempotencyKeysAreUnique(denyRecordingConsent(s, callId)))
  ensures (inv(s) ==> canDenyRecordingConsent(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(denyRecordingConsent(s, callId)))
  ensures (inv(s) ==> canDenyRecordingConsent(s, callId) ==> alwaysRecordingRequiresExplicitConsent(denyRecordingConsent(s, callId)))
  ensures (inv(s) ==> canDenyRecordingConsent(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "denyRecordingConsent", denyRecordingConsent(s, callId)))
{
  if inv(s) && canDenyRecordingConsent(s, callId) {
    AllCallsFindSelf(s);
    var after := denyRecordingConsent(s, callId);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma persistRecording_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canPersistRecording(s, callId) ==> alwaysCallIdsAreUnique(persistRecording(s, callId)))
  ensures (inv(s) ==> canPersistRecording(s, callId) ==> alwaysIdempotencyKeysAreUnique(persistRecording(s, callId)))
  ensures (inv(s) ==> canPersistRecording(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(persistRecording(s, callId)))
  ensures (inv(s) ==> canPersistRecording(s, callId) ==> alwaysRecordingRequiresExplicitConsent(persistRecording(s, callId)))
  ensures (inv(s) ==> canPersistRecording(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "persistRecording", persistRecording(s, callId)))
{
  if inv(s) && canPersistRecording(s, callId) {
    AllCallsFindSelf(s);
    var after := persistRecording(s, callId);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma completeCall_ensures(s: CallState, callId: string, hangupConfirmed: bool)
  ensures (inv(s) ==> canCompleteCall(s, callId, hangupConfirmed) ==> alwaysCallIdsAreUnique(completeCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canCompleteCall(s, callId, hangupConfirmed) ==> alwaysIdempotencyKeysAreUnique(completeCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canCompleteCall(s, callId, hangupConfirmed) ==> alwaysAudioLeaseExclusiveAndConsistent(completeCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canCompleteCall(s, callId, hangupConfirmed) ==> alwaysRecordingRequiresExplicitConsent(completeCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canCompleteCall(s, callId, hangupConfirmed) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "completeCall", completeCall(s, callId, hangupConfirmed)))
{
  if inv(s) && canCompleteCall(s, callId, hangupConfirmed) {
    AllCallsFindSelf(s);
    var after := completeCall(s, callId, hangupConfirmed);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma endCall_ensures(s: CallState, callId: string, hangupConfirmed: bool)
  ensures (inv(s) ==> canEndCall(s, callId, hangupConfirmed) ==> alwaysCallIdsAreUnique(endCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canEndCall(s, callId, hangupConfirmed) ==> alwaysIdempotencyKeysAreUnique(endCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canEndCall(s, callId, hangupConfirmed) ==> alwaysAudioLeaseExclusiveAndConsistent(endCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canEndCall(s, callId, hangupConfirmed) ==> alwaysRecordingRequiresExplicitConsent(endCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canEndCall(s, callId, hangupConfirmed) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "endCall", endCall(s, callId, hangupConfirmed)))
{
  if inv(s) && canEndCall(s, callId, hangupConfirmed) {
    AllCallsFindSelf(s);
    var after := endCall(s, callId, hangupConfirmed);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma failCall_ensures(s: CallState, callId: string, hangupConfirmed: bool)
  ensures (inv(s) ==> canFailCall(s, callId, hangupConfirmed) ==> alwaysCallIdsAreUnique(failCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canFailCall(s, callId, hangupConfirmed) ==> alwaysIdempotencyKeysAreUnique(failCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canFailCall(s, callId, hangupConfirmed) ==> alwaysAudioLeaseExclusiveAndConsistent(failCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canFailCall(s, callId, hangupConfirmed) ==> alwaysRecordingRequiresExplicitConsent(failCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canFailCall(s, callId, hangupConfirmed) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "failCall", failCall(s, callId, hangupConfirmed)))
{
  if inv(s) && canFailCall(s, callId, hangupConfirmed) {
    AllCallsFindSelf(s);
    var after := failCall(s, callId, hangupConfirmed);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma killCall_ensures(s: CallState, callId: string, hangupConfirmed: bool)
  ensures (inv(s) ==> canKillCall(s, callId, hangupConfirmed) ==> alwaysCallIdsAreUnique(killCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canKillCall(s, callId, hangupConfirmed) ==> alwaysIdempotencyKeysAreUnique(killCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canKillCall(s, callId, hangupConfirmed) ==> alwaysAudioLeaseExclusiveAndConsistent(killCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canKillCall(s, callId, hangupConfirmed) ==> alwaysRecordingRequiresExplicitConsent(killCall(s, callId, hangupConfirmed)))
  ensures (inv(s) ==> canKillCall(s, callId, hangupConfirmed) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "killCall", killCall(s, callId, hangupConfirmed)))
{
  if inv(s) && canKillCall(s, callId, hangupConfirmed) {
    AllCallsFindSelf(s);
    var after := killCall(s, callId, hangupConfirmed);
    MapPreservesCallIds(s, after);
    MapPreservesIdemKeys(s, after);
    var c :| c in s.calls && c.callId == callId;
    assert findCall(s.calls, callId) == c;
  }
}

lemma FilterTwice<T>(p: T -> bool, q: T -> bool, xs: seq<T>)
  requires forall x :: x in xs && p(x) ==> q(x)
  ensures ProofLib.Filter(p, ProofLib.Filter(q, xs)) == ProofLib.Filter(p, xs)
  decreases |xs|
{
  if |xs| == 0 {
    ProofLib.FilterNil(q, xs);
    ProofLib.FilterNil(p, xs);
    assert ProofLib.Filter(q, xs) == xs;
  } else {
    var last := xs[|xs| - 1];
    var rest := xs[..|xs| - 1];
    assert xs == rest + [last];
    assert last in xs;
    FilterTwice(p, q, rest);
    ProofLib.FilterAppend(q, rest, last);
    ProofLib.FilterAppend(p, rest, last);
    var kept := ProofLib.Filter(q, rest);
    if q(last) {
      assert ProofLib.Filter(q, xs) == kept + [last];
      ProofLib.FilterAppend(p, kept, last);
    } else {
      assert !p(last);
      assert ProofLib.Filter(q, xs) == kept + [] == kept;
      assert ProofLib.Filter(p, xs) == ProofLib.Filter(p, rest) + [] == ProofLib.Filter(p, rest);
    }
  }
}

lemma FilterNoLonger<T>(p: T -> bool, q: T -> bool, xs: seq<T>)
  ensures |ProofLib.Filter(p, ProofLib.Filter(q, xs))| <= |ProofLib.Filter(p, xs)|
  decreases |xs|
{
  if |xs| == 0 {
    ProofLib.FilterNil(q, xs);
    ProofLib.FilterNil(p, xs);
    assert ProofLib.Filter(q, xs) == xs;
  } else {
    var last := xs[|xs| - 1];
    var rest := xs[..|xs| - 1];
    assert xs == rest + [last];
    FilterNoLonger(p, q, rest);
    ProofLib.FilterAppend(q, rest, last);
    ProofLib.FilterAppend(p, rest, last);
    var kept := ProofLib.Filter(q, rest);
    if q(last) {
      assert ProofLib.Filter(q, xs) == kept + [last];
      ProofLib.FilterAppend(p, kept, last);
    } else {
      assert ProofLib.Filter(q, xs) == kept + [] == kept;
    }
  }
}

lemma forgetCall_ensures(s: CallState, callId: string)
  ensures (inv(s) ==> canForgetCall(s, callId) ==> alwaysCallIdsAreUnique(forgetCall(s, callId)))
  ensures (inv(s) ==> canForgetCall(s, callId) ==> alwaysIdempotencyKeysAreUnique(forgetCall(s, callId)))
  ensures (inv(s) ==> canForgetCall(s, callId) ==> alwaysAudioLeaseExclusiveAndConsistent(forgetCall(s, callId)))
  ensures (inv(s) ==> canForgetCall(s, callId) ==> alwaysRecordingRequiresExplicitConsent(forgetCall(s, callId)))
  ensures (inv(s) ==> canForgetCall(s, callId) ==> stepTerminalCallsFrozenAndTurnsMonotonic(s, "forgetCall", forgetCall(s, callId)))
{
  if inv(s) && canForgetCall(s, callId) {
    AllCallsFindSelf(s);
    CallIdsBridge(s);
    IdemKeysBridge(s);
    var after := forgetCall(s, callId);
    CallIdsBridge(after);
    IdemKeysBridge(after);
    var stays := (row: CallSession) => (row.callId != callId);
    var other := (set_x: string) => !((set_x in [callId]));
    assert after.calls == ProofLib.Filter(stays, s.calls);
    assert after.callIds == ProofLib.Filter(other, s.callIds);
    forall c
      ensures c in after.calls <==> c in s.calls && c.callId != callId
    {
      ProofLib.FilterMember(stays, s.calls, c);
    }
    forall id
      ensures id in after.callIds <==> id in s.callIds && id != callId
    {
      ProofLib.FilterMember(other, s.callIds, id);
    }
    forall c | c in after.calls
      ensures |ProofLib.Filter((row: CallSession) => (row.callId == c.callId), after.calls)| == 1
      ensures |ProofLib.Filter((row: CallSession) => (row.idempotencyKey == c.idempotencyKey), after.calls)| == 1
      ensures findCall(after.calls, c.callId) == c
    {
      var sameId := (row: CallSession) => (row.callId == c.callId);
      FilterTwice(sameId, stays, s.calls);
      var sameKey := (row: CallSession) => (row.idempotencyKey == c.idempotencyKey);
      ProofLib.FilterMember(sameKey, after.calls, c);
      FilterNoLonger(sameKey, stays, s.calls);
      FindCallAt(after.calls, c);
    }
    var gone :| gone in s.calls && gone.callId == callId;
    assert findCall(s.calls, callId) == gone;
  }
}
