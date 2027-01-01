lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma WithoutOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in ProofLib.Filter((set_x: string) => !((set_x in [v])), xs) <==> x in xs && x != v
{
  forall x
    ensures x in ProofLib.Filter((set_x: string) => !((set_x in [v])), xs) <==> x in xs && x != v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in [v])), xs, x);
  }
}

lemma OnePlaceAfterLeaving(s: Access, after: Access, email: string)
  requires alwaysAnAddressStandsInOnePlace(s)
  requires forall x :: x in after.inLine <==> x in s.inLine && x != email
  requires forall x :: x in after.invited <==> x in s.invited && x != email
  requires forall x :: x in after.accounts ==> x in s.accounts || x == email
  ensures alwaysAnAddressStandsInOnePlace(after)
{
  forall e | e in after.inLine
    ensures e != "" && !(e in after.invited) && !(e in after.accounts)
  {
    assert e in s.inLine;
    assert e != "" && !(e in s.invited) && !(e in s.accounts);
  }
  forall e | e in after.invited
    ensures e != "" && !(e in after.accounts)
  {
    assert e in s.invited;
    assert e != "" && !(e in s.accounts);
  }
}

lemma OnePlaceWhenNobodyMoved(s: Access, after: Access)
  requires alwaysAnAddressStandsInOnePlace(s)
  requires after.inLine == s.inLine && after.invited == s.invited && after.accounts == s.accounts
  ensures alwaysAnAddressStandsInOnePlace(after)
{
}

lemma askCode_ensures(s: Access, codeId: string, email: string)
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> alwaysACodeIsTriedAtMostFiveTimes(askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> alwaysAnAddressStandsInOnePlace(askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> alwaysEveryKeyBelongsToAnAccount(askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> stepAUsedOrDeadCodeStaysThatWay(s, askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> stepAnAccountOpensOnlyWithACodeAndOpenSignups(s, "askCode", askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> stepOnlyTheOwnerLetsSomebodyIn(s, "askCode", askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> stepACopiedKeyNeverBecomesTheOwnMac(s, askCode(s, codeId, email)))
  ensures (inv(s) ==> canAskCode(s, codeId, email) ==> stepAKeyNeverChangesHandsOrComesBack(s, askCode(s, codeId, email)))
{
  if inv(s) && canAskCode(s, codeId, email) {
    var after := askCode(s, codeId, email);
    assert after.codeIds == s.codeIds + ProofLib.Filter((set_x: string) => !((set_x in s.codeIds)), [codeId]);
    AddOneStr(s.codeIds, codeId);
    forall id | id in after.codeIds
      ensures codeOf(after, id) == if id == codeId then SignInCode(email, 0, CodeOpen, s.clock + codeSeconds) else codeOf(s, id)
    {}
  }
}

lemma tryCode_ensures(s: Access, codeId: string, right: bool, agreed: bool)
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> alwaysACodeIsTriedAtMostFiveTimes(tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> alwaysAnAddressStandsInOnePlace(tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> alwaysEveryKeyBelongsToAnAccount(tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> stepAUsedOrDeadCodeStaysThatWay(s, tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> stepAnAccountOpensOnlyWithACodeAndOpenSignups(s, "tryCode", tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> stepOnlyTheOwnerLetsSomebodyIn(s, "tryCode", tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> stepACopiedKeyNeverBecomesTheOwnMac(s, tryCode(s, codeId, right, agreed)))
  ensures (inv(s) ==> canTryCode(s, codeId, right, agreed) ==> stepAKeyNeverChangesHandsOrComesBack(s, tryCode(s, codeId, right, agreed)))
{
  if inv(s) && canTryCode(s, codeId, right, agreed) {
    var after := tryCode(s, codeId, right, agreed);
    if right {
      var email := codeOf(s, codeId).email;
      assert after.accounts == s.accounts + ProofLib.Filter((set_x: string) => !((set_x in s.accounts)), [email]);
      AddOneStr(s.accounts, email);
      assert after.inLine == ProofLib.Filter((set_x: string) => !((set_x in [email])), s.inLine);
      WithoutOneStr(s.inLine, email);
      assert after.invited == ProofLib.Filter((set_x: string) => !((set_x in [email])), s.invited);
      WithoutOneStr(s.invited, email);
      OnePlaceAfterLeaving(s, after, email);
    } else {
      OnePlaceWhenNobodyMoved(s, after);
    }
  }
}

lemma getInLine_ensures(s: Access, email: string)
  ensures (inv(s) ==> canGetInLine(s, email) ==> alwaysACodeIsTriedAtMostFiveTimes(getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> alwaysAnAddressStandsInOnePlace(getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> alwaysEveryKeyBelongsToAnAccount(getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> stepAUsedOrDeadCodeStaysThatWay(s, getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> stepAnAccountOpensOnlyWithACodeAndOpenSignups(s, "getInLine", getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> stepOnlyTheOwnerLetsSomebodyIn(s, "getInLine", getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> stepACopiedKeyNeverBecomesTheOwnMac(s, getInLine(s, email)))
  ensures (inv(s) ==> canGetInLine(s, email) ==> stepAKeyNeverChangesHandsOrComesBack(s, getInLine(s, email)))
{
  if inv(s) && canGetInLine(s, email) {
    var after := getInLine(s, email);
    assert after.inLine == s.inLine + ProofLib.Filter((set_x: string) => !((set_x in s.inLine)), [email]);
    AddOneStr(s.inLine, email);
  }
}

lemma letIn_ensures(s: Access, email: string)
  ensures (inv(s) ==> canLetIn(s, email) ==> alwaysACodeIsTriedAtMostFiveTimes(letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> alwaysAnAddressStandsInOnePlace(letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> alwaysEveryKeyBelongsToAnAccount(letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> stepAUsedOrDeadCodeStaysThatWay(s, letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> stepAnAccountOpensOnlyWithACodeAndOpenSignups(s, "letIn", letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> stepOnlyTheOwnerLetsSomebodyIn(s, "letIn", letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> stepACopiedKeyNeverBecomesTheOwnMac(s, letIn(s, email)))
  ensures (inv(s) ==> canLetIn(s, email) ==> stepAKeyNeverChangesHandsOrComesBack(s, letIn(s, email)))
{
  if inv(s) && canLetIn(s, email) {
    var after := letIn(s, email);
    assert after.inLine == ProofLib.Filter((set_x: string) => !((set_x in [email])), s.inLine);
    WithoutOneStr(s.inLine, email);
    assert after.invited == s.invited + ProofLib.Filter((set_x: string) => !((set_x in s.invited)), [email]);
    AddOneStr(s.invited, email);
  }
}

lemma leaveLine_ensures(s: Access, email: string)
  ensures (inv(s) ==> canLeaveLine(s, email) ==> alwaysACodeIsTriedAtMostFiveTimes(leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> alwaysAnAddressStandsInOnePlace(leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> alwaysEveryKeyBelongsToAnAccount(leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> stepAUsedOrDeadCodeStaysThatWay(s, leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> stepAnAccountOpensOnlyWithACodeAndOpenSignups(s, "leaveLine", leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> stepOnlyTheOwnerLetsSomebodyIn(s, "leaveLine", leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> stepACopiedKeyNeverBecomesTheOwnMac(s, leaveLine(s, email)))
  ensures (inv(s) ==> canLeaveLine(s, email) ==> stepAKeyNeverChangesHandsOrComesBack(s, leaveLine(s, email)))
{
  if inv(s) && canLeaveLine(s, email) {
    var after := leaveLine(s, email);
    assert after.inLine == ProofLib.Filter((set_x: string) => !((set_x in [email])), s.inLine);
    WithoutOneStr(s.inLine, email);
    assert after.invited == ProofLib.Filter((set_x: string) => !((set_x in [email])), s.invited);
    WithoutOneStr(s.invited, email);
    OnePlaceAfterLeaving(s, after, email);
  }
}

lemma makeKey_ensures(s: Access, keyId: string, kind: KeyKind, account: string)
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> alwaysACodeIsTriedAtMostFiveTimes(makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> alwaysAnAddressStandsInOnePlace(makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> alwaysEveryKeyBelongsToAnAccount(makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> stepAUsedOrDeadCodeStaysThatWay(s, makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> stepAnAccountOpensOnlyWithACodeAndOpenSignups(s, "makeKey", makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> stepOnlyTheOwnerLetsSomebodyIn(s, "makeKey", makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> stepACopiedKeyNeverBecomesTheOwnMac(s, makeKey(s, keyId, kind, account)))
  ensures (inv(s) ==> canMakeKey(s, keyId, account) ==> stepAKeyNeverChangesHandsOrComesBack(s, makeKey(s, keyId, kind, account)))
{
  if inv(s) && canMakeKey(s, keyId, account) {
    var after := makeKey(s, keyId, kind, account);
    assert after.keyIds == s.keyIds + ProofLib.Filter((set_x: string) => !((set_x in s.keyIds)), [keyId]);
    AddOneStr(s.keyIds, keyId);
  }
}
