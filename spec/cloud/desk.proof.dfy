lemma closeService_ensures(d: Desk, service: Service)
  ensures (inv(d) ==> canCloseService(d, service) ==> alwaysTheDayIsCountedFromZero(closeService(d, service)))
  ensures (inv(d) ==> canCloseService(d, service) ==> stepStoppingChangesNothingElse(d, "closeService", closeService(d, service)))
  ensures (inv(d) ==> canCloseService(d, service) ==> stepOnlyTheOwnerOpensAService(d, "closeService", closeService(d, service)))
  ensures (inv(d) ==> canCloseService(d, service) ==> stepNothingStartsWhileStoppedOrOverTheLimit(d, "closeService", closeService(d, service)))
  ensures (inv(d) ==> canCloseService(d, service) ==> stepTheTwoLimitsDoNotTouchEachOther(d, "closeService", closeService(d, service)))
{
  if inv(d) && canCloseService(d, service) {
    var after := closeService(d, service);
    var p := (set_x: Service) => !((set_x in [service]));
    assert after.open == ProofLib.Filter(p, d.open);
    forall s | s in after.open
      ensures s in d.open
    {
      ProofLib.FilterMember(p, d.open, s);
    }
  }
}
