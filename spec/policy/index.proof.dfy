lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma storeSecret_ensures(s: PolicyState, secretId: string, apiKey: string)
  ensures (inv(s) ==> canStoreSecret(s, secretId) ==> alwaysPolicyIdentifiersNonEmpty(storeSecret(s, secretId, apiKey)))
  ensures (inv(s) ==> canStoreSecret(s, secretId) ==> alwaysAuditLogStrictlySequenced(storeSecret(s, secretId, apiKey)))
  ensures (inv(s) ==> canStoreSecret(s, secretId) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "storeSecret", storeSecret(s, secretId, apiKey)))
  ensures (inv(s) ==> canStoreSecret(s, secretId) ==> stepClockNeverRegresses(s, storeSecret(s, secretId, apiKey)))
  ensures (inv(s) ==> canStoreSecret(s, secretId) ==> stepAuditLogIsAppendOnly(s, "storeSecret", storeSecret(s, secretId, apiKey)))
{
  if inv(s) && canStoreSecret(s, secretId) {
    var after := storeSecret(s, secretId, apiKey);
    assert after.configuredSecretIds == s.configuredSecretIds + ProofLib.Filter((set_x: string) => !((set_x in s.configuredSecretIds)), [secretId]);
    AddOneStr(s.configuredSecretIds, secretId);
  }
}

lemma saveNumber_ensures(s: PolicyState, destination: string)
  ensures (inv(s) ==> canSaveNumber(s, destination) ==> alwaysPolicyIdentifiersNonEmpty(saveNumber(s, destination)))
  ensures (inv(s) ==> canSaveNumber(s, destination) ==> alwaysAuditLogStrictlySequenced(saveNumber(s, destination)))
  ensures (inv(s) ==> canSaveNumber(s, destination) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "saveNumber", saveNumber(s, destination)))
  ensures (inv(s) ==> canSaveNumber(s, destination) ==> stepClockNeverRegresses(s, saveNumber(s, destination)))
  ensures (inv(s) ==> canSaveNumber(s, destination) ==> stepAuditLogIsAppendOnly(s, "saveNumber", saveNumber(s, destination)))
{
  if inv(s) && canSaveNumber(s, destination) {
    var after := saveNumber(s, destination);
    assert after.addressBook == s.addressBook + ProofLib.Filter((set_x: string) => !((set_x in s.addressBook)), [destination]);
    AddOneStr(s.addressBook, destination);
  }
}

lemma forgetNumber_ensures(s: PolicyState, destination: string)
  ensures (inv(s) ==> canForgetNumber(s, destination) ==> alwaysPolicyIdentifiersNonEmpty(forgetNumber(s, destination)))
  ensures (inv(s) ==> canForgetNumber(s, destination) ==> alwaysAuditLogStrictlySequenced(forgetNumber(s, destination)))
  ensures (inv(s) ==> canForgetNumber(s, destination) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "forgetNumber", forgetNumber(s, destination)))
  ensures (inv(s) ==> canForgetNumber(s, destination) ==> stepClockNeverRegresses(s, forgetNumber(s, destination)))
  ensures (inv(s) ==> canForgetNumber(s, destination) ==> stepAuditLogIsAppendOnly(s, "forgetNumber", forgetNumber(s, destination)))
{
  if inv(s) && canForgetNumber(s, destination) {
    var after := forgetNumber(s, destination);
    var p := (set_x: string) => !((set_x in [destination]));
    assert after.addressBook == ProofLib.Filter(p, s.addressBook);
    forall d | d in after.addressBook
      ensures d in s.addressBook
    {
      ProofLib.FilterMember(p, s.addressBook, d);
    }
  }
}

lemma neverCallAgain_ensures(s: PolicyState, destination: string)
  ensures (inv(s) ==> canNeverCallAgain(s, destination) ==> alwaysPolicyIdentifiersNonEmpty(neverCallAgain(s, destination)))
  ensures (inv(s) ==> canNeverCallAgain(s, destination) ==> alwaysAuditLogStrictlySequenced(neverCallAgain(s, destination)))
  ensures (inv(s) ==> canNeverCallAgain(s, destination) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "neverCallAgain", neverCallAgain(s, destination)))
  ensures (inv(s) ==> canNeverCallAgain(s, destination) ==> stepClockNeverRegresses(s, neverCallAgain(s, destination)))
  ensures (inv(s) ==> canNeverCallAgain(s, destination) ==> stepAuditLogIsAppendOnly(s, "neverCallAgain", neverCallAgain(s, destination)))
{
  if inv(s) && canNeverCallAgain(s, destination) {
    var after := neverCallAgain(s, destination);
    assert after.neverAgain == s.neverAgain + ProofLib.Filter((set_x: string) => !((set_x in s.neverAgain)), [destination]);
    AddOneStr(s.neverAgain, destination);
  }
}

lemma allowCallsAgain_ensures(s: PolicyState, destination: string)
  ensures (inv(s) ==> canAllowCallsAgain(s, destination) ==> alwaysPolicyIdentifiersNonEmpty(allowCallsAgain(s, destination)))
  ensures (inv(s) ==> canAllowCallsAgain(s, destination) ==> alwaysAuditLogStrictlySequenced(allowCallsAgain(s, destination)))
  ensures (inv(s) ==> canAllowCallsAgain(s, destination) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "allowCallsAgain", allowCallsAgain(s, destination)))
  ensures (inv(s) ==> canAllowCallsAgain(s, destination) ==> stepClockNeverRegresses(s, allowCallsAgain(s, destination)))
  ensures (inv(s) ==> canAllowCallsAgain(s, destination) ==> stepAuditLogIsAppendOnly(s, "allowCallsAgain", allowCallsAgain(s, destination)))
{
  if inv(s) && canAllowCallsAgain(s, destination) {
    var after := allowCallsAgain(s, destination);
    var p := (set_x: string) => !((set_x in [destination]));
    assert after.neverAgain == ProofLib.Filter(p, s.neverAgain);
    forall d | d in after.neverAgain
      ensures d in s.neverAgain
    {
      ProofLib.FilterMember(p, s.neverAgain, d);
    }
  }
}

lemma evaluateDial_ensures(s: PolicyState, destination: string, startedBy: StartedBy, kind: NumberKind, taskKind: TaskKind, stopWasPressed: bool, personSaidYes: bool)
  ensures (inv(s) ==> canEvaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes) ==> alwaysPolicyIdentifiersNonEmpty(evaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes)))
  ensures (inv(s) ==> canEvaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes) ==> alwaysAuditLogStrictlySequenced(evaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes)))
  ensures (inv(s) ==> canEvaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "evaluateDial", evaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes)))
  ensures (inv(s) ==> canEvaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes) ==> stepClockNeverRegresses(s, evaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes)))
  ensures (inv(s) ==> canEvaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes) ==> stepAuditLogIsAppendOnly(s, "evaluateDial", evaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes)))
{
  if inv(s) && canEvaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes) {
    var after := evaluateDial(s, destination, startedBy, kind, taskKind, stopWasPressed, personSaidYes);
    AddOneStr(s.addressBook, destination);
    assert forall d :: d in after.addressBook ==> d in s.addressBook || d == destination;
  }
}

lemma noteCalled_ensures(s: PolicyState, destination: string)
  ensures (inv(s) ==> canNoteCalled(s, destination) ==> alwaysPolicyIdentifiersNonEmpty(noteCalled(s, destination)))
  ensures (inv(s) ==> canNoteCalled(s, destination) ==> alwaysAuditLogStrictlySequenced(noteCalled(s, destination)))
  ensures (inv(s) ==> canNoteCalled(s, destination) ==> stepNobodyIsTakenOffTheNeverListByItself(s, "noteCalled", noteCalled(s, destination)))
  ensures (inv(s) ==> canNoteCalled(s, destination) ==> stepClockNeverRegresses(s, noteCalled(s, destination)))
  ensures (inv(s) ==> canNoteCalled(s, destination) ==> stepAuditLogIsAppendOnly(s, "noteCalled", noteCalled(s, destination)))
{
}
