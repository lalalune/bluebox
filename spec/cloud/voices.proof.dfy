lemma AddOneStr(xs: seq<string>, v: string)
  ensures forall x :: x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
{
  forall x
    ensures x in xs + ProofLib.Filter((set_x: string) => !((set_x in xs)), [v]) <==> x in xs || x == v
  {
    ProofLib.FilterMember((set_x: string) => !((set_x in xs)), [v], x);
  }
}

lemma copyVoice_ensures(s: Voices, voiceId: string, sentenceId: string, account: string, allowed: int, heard: bool, agreed: bool, replacedId: string)
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> alwaysEveryVoiceHasItsOwnReadSentence(copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> alwaysALostCopyIsNoVoice(copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAUsedSentenceStaysUsed(s, copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAVoiceStartsOnlyWithAFreshSentence(s, "copyVoice", copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepTheOldVoiceGoesOnlyWhenTheNewOneIsThere(s, "copyVoice", copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepALostCopyIsKeptInMindUntilItIsGone(s, "copyVoice", copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepALostCopyChangesNoVoice(s, "copyVoice", copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAVoiceNeverChangesHandsOrComesBack(s, copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAVoiceIsGoneOnlyAfterItWasRemoved(s, copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepNoVoiceEndsByItselfInTheFirstWeek(s, "copyVoice", copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
{
  if inv(s) && canCopyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) {
    var after := copyVoice(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId);
    assert after.voiceIds == s.voiceIds + ProofLib.Filter((set_x: string) => !((set_x in s.voiceIds)), [voiceId]);
    AddOneStr(s.voiceIds, voiceId);
    forall id | id in after.voiceIds
      ensures voiceOf(after, id) ==
        if id == voiceId then CopiedVoice(account, sentenceId, s.clock, VoiceLive)
        else if id == replacedId && takesThePlaceOf(s, replacedId, account) then voiceOf(s, id).(status := VoiceRemoved)
        else voiceOf(s, id)
      ensures id != voiceId ==> id in s.voiceIds && voiceOf(s, id).sentenceId != sentenceId
    {}
  }
}

lemma loseCopy_ensures(s: Voices, voiceId: string, sentenceId: string, account: string, allowed: int, heard: bool, agreed: bool, replacedId: string)
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> alwaysEveryVoiceHasItsOwnReadSentence(loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> alwaysALostCopyIsNoVoice(loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAUsedSentenceStaysUsed(s, loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAVoiceStartsOnlyWithAFreshSentence(s, "loseCopy", loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepTheOldVoiceGoesOnlyWhenTheNewOneIsThere(s, "loseCopy", loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepALostCopyIsKeptInMindUntilItIsGone(s, "loseCopy", loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepALostCopyChangesNoVoice(s, "loseCopy", loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAVoiceNeverChangesHandsOrComesBack(s, loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepAVoiceIsGoneOnlyAfterItWasRemoved(s, loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
  ensures (inv(s) ==> canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) ==> stepNoVoiceEndsByItselfInTheFirstWeek(s, "loseCopy", loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId)))
{
  if inv(s) && canLoseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId) {
    var after := loseCopy(s, voiceId, sentenceId, account, allowed, heard, agreed, replacedId);
    assert after.lost == s.lost + ProofLib.Filter((set_x: string) => !((set_x in s.lost)), [voiceId]);
    AddOneStr(s.lost, voiceId);
  }
}

lemma forgetLostCopy_ensures(s: Voices, voiceId: string)
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> alwaysEveryVoiceHasItsOwnReadSentence(forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> alwaysALostCopyIsNoVoice(forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepAUsedSentenceStaysUsed(s, forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepAVoiceStartsOnlyWithAFreshSentence(s, "forgetLostCopy", forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepTheOldVoiceGoesOnlyWhenTheNewOneIsThere(s, "forgetLostCopy", forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepALostCopyIsKeptInMindUntilItIsGone(s, "forgetLostCopy", forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepALostCopyChangesNoVoice(s, "forgetLostCopy", forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepAVoiceNeverChangesHandsOrComesBack(s, forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepAVoiceIsGoneOnlyAfterItWasRemoved(s, forgetLostCopy(s, voiceId)))
  ensures (inv(s) ==> canForgetLostCopy(s, voiceId) ==> stepNoVoiceEndsByItselfInTheFirstWeek(s, "forgetLostCopy", forgetLostCopy(s, voiceId)))
{
  if inv(s) && canForgetLostCopy(s, voiceId) {
    var after := forgetLostCopy(s, voiceId);
    assert after.lost == ProofLib.Filter((set_x: string) => !((set_x in [voiceId])), s.lost);
    forall id | id in after.lost
      ensures id in s.lost
    {
      ProofLib.FilterMember((set_x: string) => !((set_x in [voiceId])), s.lost, id);
    }
  }
}
