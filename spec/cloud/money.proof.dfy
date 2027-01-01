lemma MultiplyKeepsOrder(a: int, b: int, c: int)
  requires a <= b && 0 <= c
  ensures a * c <= b * c
  decreases c
{
  if c > 0 {
    MultiplyKeepsOrder(a, b, c - 1);
  }
}

lemma QuotientStaysBelow(x: int, d: int, k: int)
  requires d > 0 && 0 <= x < k * d
  ensures 0 <= x / d < k
{
  var q := x / d;
  assert x == q * d + x % d;
  if q >= k {
    MultiplyKeepsOrder(k, q, d);
  }
}

lemma lawAShareReturnedIsNeverMoreThanTheCredit_ensures(credit: int, charged: int, returned: int)
  ensures (lawAShareReturnedIsNeverMoreThanTheCredit(credit, charged, returned) == true)
{
  if credit >= 0 && 0 < returned < charged {
    var x := ((credit * returned) + charged) - 1;
    MultiplyKeepsOrder(returned, charged, credit);
    assert credit * returned == returned * credit;
    assert credit * charged == charged * credit;
    assert (credit + 1) * charged == credit * charged + charged;
    MultiplyKeepsOrder(0, credit, returned);
    QuotientStaysBelow(x, charged, credit + 1);
  }
}

lemma PaidInFrom(init: int, ps: seq<Payment>)
  ensures Std.Collections.Seq.FoldLeft((sum: int, p: Payment) => (sum + p.credit), init, ps) == init + paidIn(ps)
  decreases |ps|
{
  if |ps| > 0 {
    PaidInFrom(init + ps[0].credit, ps[1..]);
    PaidInFrom(ps[0].credit, ps[1..]);
  }
}

lemma PaidInAppend(ps: seq<Payment>, last: Payment)
  ensures paidIn(ps + [last]) == paidIn(ps) + last.credit
{
  ProofLib.FoldLeftAppend((sum: int, p: Payment) => (sum + p.credit), 0, ps, last);
}

lemma PaidInSameCredits(ps: seq<Payment>, qs: seq<Payment>)
  requires |ps| == |qs|
  requires forall i :: 0 <= i < |ps| ==> ps[i].credit == qs[i].credit
  ensures paidIn(ps) == paidIn(qs)
{
  ProofLib.FoldLeftPointwise((sum: int, p: Payment) => (sum + p.credit), (sum: int, p: Payment) => (sum + p.credit), 0, ps, qs);
}

lemma TakenOutFrom(init: int, ps: seq<Payment>)
  requires forall p :: p in ps ==> takenBack(p) >= 0
  ensures Std.Collections.Seq.FoldLeft((sum: int, p: Payment) => (sum + takenBack(p)), init, ps) >= init
  decreases |ps|
{
  if |ps| > 0 {
    assert ps[0] in ps;
    forall p | p in ps[1..]
      ensures takenBack(p) >= 0
    {
      assert p in ps;
    }
    TakenOutFrom(init + takenBack(ps[0]), ps[1..]);
  }
}

lemma TakenOutIsNeverNegative(w: Wallet)
  requires alwaysEachPaymentIsWholeAndCountedOnce(w)
  ensures takenOut(w.payments) >= 0
{
  forall p | p in w.payments
    ensures takenBack(p) >= 0
  {}
  TakenOutFrom(0, w.payments);
}

lemma HeldFrom(init: int, hs: seq<Hold>)
  ensures Std.Collections.Seq.FoldLeft((sum: int, h: Hold) => (sum + h.amount), init, hs) == init + heldNow(hs)
  decreases |hs|
{
  if |hs| > 0 {
    HeldFrom(init + hs[0].amount, hs[1..]);
    HeldFrom(hs[0].amount, hs[1..]);
  }
}

lemma HeldCons(hs: seq<Hold>)
  requires |hs| > 0
  ensures heldNow(hs) == hs[0].amount + heldNow(hs[1..])
{
  HeldFrom(hs[0].amount, hs[1..]);
}

lemma HeldAppend(hs: seq<Hold>, last: Hold)
  ensures heldNow(hs + [last]) == heldNow(hs) + last.amount
{
  ProofLib.FoldLeftAppend((sum: int, h: Hold) => (sum + h.amount), 0, hs, last);
}

lemma HeldWithoutIsNoMore(hs: seq<Hold>, holdId: int)
  requires forall h :: h in hs ==> h.amount > 0
  ensures heldNow(ProofLib.Filter((other: Hold) => (other.id != holdId), hs)) <= heldNow(hs)
  decreases |hs|
{
  var keep := (other: Hold) => (other.id != holdId);
  if |hs| == 0 {
    ProofLib.FilterNil(keep, hs);
  } else {
    var rest := ProofLib.Filter(keep, hs[1..]);
    assert hs[0] in hs;
    forall h | h in hs[1..]
      ensures h.amount > 0
    {
      assert h in hs;
    }
    HeldWithoutIsNoMore(hs[1..], holdId);
    HeldCons(hs);
    ProofLib.FilterCons(keep, hs);
    if keep(hs[0]) {
      assert ProofLib.Filter(keep, hs) == [hs[0]] + rest;
      HeldCons([hs[0]] + rest);
      assert ([hs[0]] + rest)[1..] == rest;
    } else {
      assert ProofLib.Filter(keep, hs) == rest;
    }
  }
}

lemma HeldWithout(hs: seq<Hold>, holdId: int, gone: Hold)
  requires gone in hs && gone.id == holdId
  requires forall h :: h in hs ==> h.amount > 0
  ensures heldNow(ProofLib.Filter((other: Hold) => (other.id != holdId), hs)) + gone.amount <= heldNow(hs)
  decreases |hs|
{
  var keep := (other: Hold) => (other.id != holdId);
  var rest := ProofLib.Filter(keep, hs[1..]);
  assert hs[0] in hs;
  forall h | h in hs[1..]
    ensures h.amount > 0
  {
    assert h in hs;
  }
  HeldCons(hs);
  ProofLib.FilterCons(keep, hs);
  if hs[0] == gone {
    assert ProofLib.Filter(keep, hs) == rest;
    HeldWithoutIsNoMore(hs[1..], holdId);
  } else {
    assert gone in hs[1..];
    HeldWithout(hs[1..], holdId, gone);
    if keep(hs[0]) {
      assert ProofLib.Filter(keep, hs) == [hs[0]] + rest;
      HeldCons([hs[0]] + rest);
      assert ([hs[0]] + rest)[1..] == rest;
    } else {
      assert ProofLib.Filter(keep, hs) == rest;
    }
  }
}

lemma PaymentsBridge(w: Wallet)
  ensures alwaysEachPaymentIsWholeAndCountedOnce(w) <==>
    (forall p :: p in w.payments ==>
      p.id != "" && p.credit > 0 && p.refunded >= 0 && p.refunded <= p.credit && p.asOf > 0 &&
      |ProofLib.Filter((other: Payment) => (other.id == p.id), w.payments)| == 1)
{}

lemma JobsBridge(w: Wallet)
  ensures alwaysJobsAreFewAndNumberedOnce(w) <==>
    (w.nextHold >= 1 && |w.holds| <= jobsAtOnce &&
     (forall h :: h in w.holds ==>
       h.amount > 0 && h.id >= 1 && h.id < w.nextHold &&
       |ProofLib.Filter((other: Hold) => (other.id == h.id), w.holds)| == 1))
{}

lemma recordPayment_ensures(w: Wallet, id: string, credit: int, refunded: int, disputed: bool, asOf: int, day: int)
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> alwaysEachPaymentIsWholeAndCountedOnce(recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> alwaysNobodySpendsMoreThanWasPaid(recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> alwaysJobsAreFewAndNumberedOnce(recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> alwaysTheDayIsCountedFromZero(recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> stepOnlyAPaymentAddsMoney(w, "recordPayment", recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> stepAJobStartsOnlyWithMoneyLeft(w, "recordPayment", recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> stepAFinishedJobNeverComesBack(w, "recordPayment", recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> stepOnlyFinishedWorkIsCharged(w, "recordPayment", recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> stepADayNeverPassesItsLimit(w, "recordPayment", recordPayment(w, id, credit, refunded, disputed, asOf, day)))
  ensures (inv(w) ==> canRecordPayment(w, id, credit, refunded, asOf, day) ==> stepAStopTakesNoMoney(w, "recordPayment", recordPayment(w, id, credit, refunded, disputed, asOf, day)))
{
  if inv(w) && canRecordPayment(w, id, credit, refunded, asOf, day) {
    var after := recordPayment(w, id, credit, refunded, disputed, asOf, day);
    PaymentsBridge(w);
    PaymentsBridge(after);
    if exists p :: p in w.payments && p.id == id {
      assert |after.payments| == |w.payments|;
      forall i | 0 <= i < |w.payments|
        ensures after.payments[i].id == w.payments[i].id
        ensures after.payments[i].credit == w.payments[i].credit
        ensures after.payments[i].refunded >= 0 && after.payments[i].refunded <= after.payments[i].credit
        ensures after.payments[i].asOf > 0
        ensures |ProofLib.Filter((other: Payment) => (other.id == after.payments[i].id), after.payments)| == 1
      {
        assert w.payments[i] in w.payments;
        var same := (other: Payment) => (other.id == w.payments[i].id);
        ProofLib.FilterLengthPointwise(same, same, w.payments, after.payments);
      }
      PaidInSameCredits(w.payments, after.payments);
      forall p | p in w.payments
        ensures exists q :: q in after.payments && q.id == p.id && q.credit == p.credit
      {
        var i :| 0 <= i < |w.payments| && w.payments[i] == p;
        assert after.payments[i] in after.payments;
      }
    } else {
      var added := Payment(id, credit, refunded, disputed, asOf);
      assert after.payments == w.payments + [added];
      PaidInAppend(w.payments, added);
      forall p | p in after.payments
        ensures |ProofLib.Filter((other: Payment) => (other.id == p.id), after.payments)| == 1
      {
        var same := (other: Payment) => (other.id == p.id);
        ProofLib.FilterAppend(same, w.payments, added);
        if p == added {
          ProofLib.FilterNone(same, w.payments);
        } else {
          assert p in w.payments;
          assert p.id != id;
        }
      }
      forall p | p in w.payments
        ensures exists q :: q in after.payments && q.id == p.id && q.credit == p.credit
      {
        assert p in after.payments;
      }
    }
  }
}

lemma hold_ensures(w: Wallet, amount: int, day: int)
  ensures (inv(w) ==> canHold(w, amount, day) ==> alwaysEachPaymentIsWholeAndCountedOnce(hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> alwaysNobodySpendsMoreThanWasPaid(hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> alwaysJobsAreFewAndNumberedOnce(hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> alwaysTheDayIsCountedFromZero(hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> stepOnlyAPaymentAddsMoney(w, "hold", hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> stepAJobStartsOnlyWithMoneyLeft(w, "hold", hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> stepAFinishedJobNeverComesBack(w, "hold", hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> stepOnlyFinishedWorkIsCharged(w, "hold", hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> stepADayNeverPassesItsLimit(w, "hold", hold(w, amount, day)))
  ensures (inv(w) ==> canHold(w, amount, day) ==> stepAStopTakesNoMoney(w, "hold", hold(w, amount, day)))
{
  if inv(w) && canHold(w, amount, day) {
    var after := hold(w, amount, day);
    var added := Hold(w.nextHold, amount, day);
    assert after.holds == w.holds + [added];
    TakenOutIsNeverNegative(w);
    HeldAppend(w.holds, added);
    JobsBridge(w);
    JobsBridge(after);
    forall h | h in after.holds
      ensures h.amount > 0 && h.id >= 1 && h.id < after.nextHold
      ensures |ProofLib.Filter((other: Hold) => (other.id == h.id), after.holds)| == 1
    {
      var same := (other: Hold) => (other.id == h.id);
      ProofLib.FilterAppend(same, w.holds, added);
      if h == added {
        ProofLib.FilterNone(same, w.holds);
      } else {
        assert h in w.holds;
        assert h.id != w.nextHold;
      }
    }
  }
}

lemma RemovedJob(w: Wallet, holdId: int, gone: Hold, holds: seq<Hold>)
  requires alwaysJobsAreFewAndNumberedOnce(w)
  requires gone in w.holds && gone.id == holdId
  requires holds == ProofLib.Filter((other: Hold) => (other.id != holdId), w.holds)
  ensures heldNow(holds) + gone.amount <= heldNow(w.holds)
  ensures heldNow(holds) >= 0
  ensures |holds| < |w.holds|
  ensures forall h :: h in holds ==> h in w.holds
  ensures forall h :: h in holds ==> |ProofLib.Filter((other: Hold) => (other.id == h.id), holds)| == 1
{
  JobsBridge(w);
  var keep := (other: Hold) => (other.id != holdId);
  var all := (other: Hold) => true;
  HeldWithout(w.holds, holdId, gone);
  var at :| 0 <= at < |w.holds| && w.holds[at] == gone;
  ProofLib.FilterImpLength(keep, all, w.holds);
  AllKept(w.holds);
  forall h | h in holds
    ensures h in w.holds
    ensures h.amount > 0
    ensures |ProofLib.Filter((other: Hold) => (other.id == h.id), holds)| == 1
  {
    ProofLib.FilterMember(keep, w.holds, h);
    var same := (other: Hold) => (other.id == h.id);
    ProofLib.FilterOfFilterShorter(keep, same, w.holds);
    ProofLib.FilterMember(same, holds, h);
  }
  HeldIsNeverNegative(holds);
}

lemma AllKept(hs: seq<Hold>)
  ensures |ProofLib.Filter((other: Hold) => true, hs)| == |hs|
  decreases |hs|
{
  if |hs| == 0 {
    ProofLib.FilterNil((other: Hold) => true, hs);
  } else {
    ProofLib.FilterCons((other: Hold) => true, hs);
    AllKept(hs[1..]);
  }
}

lemma HeldIsNeverNegative(hs: seq<Hold>)
  requires forall h :: h in hs ==> h.amount > 0
  ensures heldNow(hs) >= 0
  decreases |hs|
{
  if |hs| > 0 {
    HeldCons(hs);
    assert hs[0] in hs;
    forall h | h in hs[1..]
      ensures h.amount > 0
    {
      assert h in hs;
    }
    HeldIsNeverNegative(hs[1..]);
  }
}

lemma finish_ensures(w: Wallet, holdId: int, charge: int)
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> alwaysEachPaymentIsWholeAndCountedOnce(finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> alwaysNobodySpendsMoreThanWasPaid(finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> alwaysJobsAreFewAndNumberedOnce(finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> alwaysTheDayIsCountedFromZero(finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> stepOnlyAPaymentAddsMoney(w, "finish", finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> stepAJobStartsOnlyWithMoneyLeft(w, "finish", finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> stepAFinishedJobNeverComesBack(w, "finish", finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> stepOnlyFinishedWorkIsCharged(w, "finish", finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> stepADayNeverPassesItsLimit(w, "finish", finish(w, holdId, charge)))
  ensures (inv(w) ==> canFinish(w, holdId, charge) ==> stepAStopTakesNoMoney(w, "finish", finish(w, holdId, charge)))
{
  if inv(w) && canFinish(w, holdId, charge) {
    var after := finish(w, holdId, charge);
    var gone :| gone in w.holds && gone.id == holdId && charge <= gone.amount;
    assert after.holds == ProofLib.Filter((other: Hold) => (other.id != holdId), w.holds);
    RemovedJob(w, holdId, gone, after.holds);
    JobsBridge(w);
    JobsBridge(after);
  }
}

lemma release_ensures(w: Wallet, holdId: int, lost: int)
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> alwaysEachPaymentIsWholeAndCountedOnce(release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> alwaysNobodySpendsMoreThanWasPaid(release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> alwaysJobsAreFewAndNumberedOnce(release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> alwaysTheDayIsCountedFromZero(release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> stepOnlyAPaymentAddsMoney(w, "release", release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> stepAJobStartsOnlyWithMoneyLeft(w, "release", release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> stepAFinishedJobNeverComesBack(w, "release", release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> stepOnlyFinishedWorkIsCharged(w, "release", release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> stepADayNeverPassesItsLimit(w, "release", release(w, holdId, lost)))
  ensures (inv(w) ==> canRelease(w, holdId, lost) ==> stepAStopTakesNoMoney(w, "release", release(w, holdId, lost)))
{
  if inv(w) && canRelease(w, holdId, lost) {
    var after := release(w, holdId, lost);
    var gone :| gone in w.holds && gone.id == holdId && lost <= gone.amount;
    assert after.holds == ProofLib.Filter((other: Hold) => (other.id != holdId), w.holds);
    RemovedJob(w, holdId, gone, after.holds);
    JobsBridge(w);
    JobsBridge(after);
  }
}

lemma PlanTimeStaysWithin(init: int, ps: seq<PlanPayment>, limitTime: int)
  requires init <= limitTime
  requires forall p :: p in ps ==> (opensTime(p) ==> p.paidUntil <= limitTime)
  ensures Std.Collections.Seq.FoldLeft((latest: int, p: PlanPayment) => (if (opensTime(p) && (p.paidUntil > latest)) then p.paidUntil else latest), init, ps) <= limitTime
  decreases |ps|
{
  if |ps| > 0 {
    assert ps[0] in ps;
    forall p | p in ps[1..]
      ensures opensTime(p) ==> p.paidUntil <= limitTime
    {
      assert p in ps;
    }
    PlanTimeStaysWithin(if (opensTime(ps[0]) && (ps[0].paidUntil > init)) then ps[0].paidUntil else init, ps[1..], limitTime);
  }
}

lemma PlanTimeCoversEach(init: int, ps: seq<PlanPayment>)
  ensures Std.Collections.Seq.FoldLeft((latest: int, p: PlanPayment) => (if (opensTime(p) && (p.paidUntil > latest)) then p.paidUntil else latest), init, ps) >= init
  ensures forall p :: p in ps ==> (opensTime(p) ==> p.paidUntil <= Std.Collections.Seq.FoldLeft((latest: int, p: PlanPayment) => (if (opensTime(p) && (p.paidUntil > latest)) then p.paidUntil else latest), init, ps))
  decreases |ps|
{
  if |ps| > 0 {
    PlanTimeCoversEach(if (opensTime(ps[0]) && (ps[0].paidUntil > init)) then ps[0].paidUntil else init, ps[1..]);
    forall p | p in ps
      ensures opensTime(p) ==> p.paidUntil <= Std.Collections.Seq.FoldLeft((latest: int, p: PlanPayment) => (if (opensTime(p) && (p.paidUntil > latest)) then p.paidUntil else latest), init, ps)
    {
      if p != ps[0] {
        assert p in ps[1..];
      }
    }
  }
}

lemma lawAPlanNeverPassesTheTimeThatStillCounts_ensures(planPayments: seq<PlanPayment>, limitTime: int)
  ensures (lawAPlanNeverPassesTheTimeThatStillCounts(planPayments, limitTime) == true)
{
  if limitTime >= 0 && (forall p :: p in planPayments ==> (opensTime(p) ==> p.paidUntil <= limitTime)) {
    PlanTimeStaysWithin(0, planPayments, limitTime);
  }
}

lemma lawPaidTimeIsNeverCutShort_ensures(planPayments: seq<PlanPayment>)
  ensures (lawPaidTimeIsNeverCutShort(planPayments) == true)
{
  PlanTimeCoversEach(0, planPayments);
}

lemma lawAPlanWithNothingPaidIsClosed_ensures(planPayments: seq<PlanPayment>)
  ensures (lawAPlanWithNothingPaidIsClosed(planPayments) == true)
{
  PlanTimeCoversEach(0, planPayments);
  if forall p :: p in planPayments ==> !opensTime(p) {
    PlanTimeStaysWithin(0, planPayments, 0);
  }
}
