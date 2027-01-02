// spec/call/errand.md, "Story: Say who, what and go, and read one answer"
import Foundation
import Testing

@testable import BlueboxKit

private func answer(_ json: String) throws -> WishAnswer { try readWishAnswer(Data(json.utf8)) }

@Suite struct TheAnswerToAWish {
    @Test func aWholeOneIsShownWordForWord() throws {
        let ready = try answer(#"""
        {"state":"ready","wishId":"wish-1","places":[{"name":"Luigi's","number":"+16155550142","street":null}],
         "task":"A table for 4","says":"Hi, I'm an AI, calling for Rose.","mayTell":["K7Q2MX"],"calledFor":"Rose"}
        """#)
        #expect(ready == .ready(Check(
            wishId: "wish-1", places: [Place(name: "Luigi's", number: "+16155550142")], task: "A table for 4",
            says: "Hi, I'm an AI, calling for Rose.", mayTell: ["K7Q2MX"], calledFor: "Rose"
        )))
    }

    @Test func itCanAskBackLetPickOrSayNo() throws {
        #expect(try answer(#"{"state":"choose","wishId":"w","found":[{"name":"A","number":"+1","street":"1 Main","town":"X"}]}"#)
            == .choose(Choice(wishId: "w", found: [Place(name: "A", number: "+1", street: "1 Main", town: "X")])))
        #expect(try answer(#"{"state":"ask","wishId":"w","question":"Which town?","kind":"something newer"}"#)
            == .ask(Question(wishId: "w", words: "Which town?", kind: .text)))
        #expect(try answer(#"{"state":"no","reason":"No.","instead":null}"#) == .no(Refusal(reason: "No.", instead: nil)))
    }

    @Test(arguments: [
        #"{"state":"ready","wishId":"w","places":[{"name":"A","number":"+1"},{"name":"B"}],"task":"t","says":"an AI"}"#,
        #"{"state":"ready","wishId":"w","places":[],"task":"t","says":"an AI"}"#,
        #"{"state":"ready","wishId":"w","places":[{"name":"A","number":"+1"}],"task":"","says":"an AI"}"#,
        #"{"state":"ready","wishId":"","places":[{"name":"A","number":"+1"}],"task":"t","says":"an AI"}"#,
        #"{"state":"choose","wishId":"w","found":[{"name":"","number":"+1"}]}"#,
        #"{"state":"choose","wishId":"w","found":[{"name":"A","number":"1"},{"name":"A","number":"2"},{"name":"A","number":"3"},{"name":"A","number":"4"},{"name":"A","number":"5"},{"name":"A","number":"6"}]}"#,
        #"{"state":"ready","wishId":"w","places":[{"name":"A","number":"+1"}],"task":"t","says":"Hi, I'm Rose."}"#,
        #"{"state":"ask","wishId":"w","question":""}"#, #"{"state":"perhaps"}"#, "[]", "<html>",
    ])
    func oneWithAHoleIsNotShown(json: String) {
        #expect(throws: (any Error).self) { try answer(json) }
    }
}

@Suite struct OneLook {
    private func seen(_ metadata: String, calls: String = "[]") throws -> Seen {
        try readSeen(Data(#"{"mode":"live","call":{"calls":\#(calls)},"metadata":\#(metadata)}"#.utf8))
    }

    @Test func itBringsTheErrandTheWordsAndTheLine() throws {
        let look = try seen(
            #"""
            {"names":{"+1":"Oak"},"callEnds":{"call-1":"NoAnswer"},"callLines":{"call-2":"On hold for 6 minutes"},
             "callNotes":{"call-2":{"startedAt":1000}},
             "transcripts":{"call-2":[{"turnId":"turn-7","speaker":"TurnCaller","text":"Hello?","timestamp":"2026-12-31T08:41:46.500Z"},
                                      {"turnId":"turn-8","speaker":"TurnAgent","text":"Hi","timestamp":"soon"},{"turnId":"turn-9","speaker":"TurnSystem","text":"beep"}]},
             "errands":[{"errandId":"e","startedAt":2000,"task":"t","ending":null,"answer":null,"proof":null,"isWritingAnswer":false,
               "places":[{"name":"A","number":"+1","state":"done","callId":"call-1","ending":"NobodyPickedUp","answer":"Nobody picked up."},
                         {"name":"B","number":"+2","state":"calling","callId":"call-2","ending":null,"answer":null},
                         {"name":"C","number":"+3","state":"waiting","callId":null,"ending":null,"answer":null}]}]}
            """#,
            calls: #"[{"callId":"call-2","destination":"+1","mode":"MacContinuity","status":"CallLive"}]"#
        )
        #expect(look.line == .onThePhone(PhoneCall(id: "call-2", number: "+1", name: "Oak")))
        #expect(look.nowOnTheLine == ["call-2": "On hold for 6 minutes"])
        #expect(look.startedAt["call-2"] == Date(timeIntervalSince1970: 1))
        #expect(look.ends == ["call-1": .noAnswer])
        #expect(look.said["call-2"]?.map(\.speaker) == [.them, .bluebox, .note])
        #expect(look.said["call-2"]?.first?.at == Date(timeIntervalSince1970: 1_798_706_506.5))
        let errand = try #require(look.errands.first)
        #expect(errand.places.map(\.state) == [.done, .calling, .waiting])
        #expect(errand.places.first?.ending == .nobodyPickedUp)
        #expect(errand.who == "A, B and C")
        #expect(errand.hasPlacesLeft)
    }

    @Test func aBrokenErrandHidesNoCall() throws {
        let look = try seen(#"{"errands":[{"errandId":"e","places":[]},{"places":[{}]},7],"callEnds":{"call-1":"MaybeOnTheLine"}}"#)
        #expect(look.errands.isEmpty)
        #expect(look.line.call?.id == "call-1")
        #expect(throws: (any Error).self) { try readSeen(Data(#"{"metadata":{}}"#.utf8)) }
    }

    @Test func savedOnesComeInBothShapes() throws {
        let row = #"[{"savedId":"s","name":"Dog","who":"the gym","what":"Ask"},{"name":"no id"}]"#
        let dog = [SavedErrand(id: "s", name: "Dog", wish: Wish(who: "the gym", what: "Ask"))]
        #expect(try readSaved(Data(row.utf8)) == dog)
        #expect(try readSaved(Data(#"{"saved":\#(row)}"#.utf8)) == dog)
        #expect(throws: (any Error).self) { try readSaved(Data("{}".utf8)) }
    }
}

// spec/console/calls.md, "Story: Call somebody from my own phone / The answer is the headline, and a good one needs a sentence of the other side"
@Suite struct HowItWent {
    private func errand(_ ending: Ending?, answer: String? = "One left.", proof: String? = "One left.") -> Errand {
        Errand(id: "e", startedAt: .now, task: "t", places: [CalledPlace(name: "A", number: "+1", state: .done, callId: "c")], ending: ending, answer: answer, proof: proof)
    }

    private func outcome(_ errand: Errand, _ end: CallEnd?, wasStopped: Bool = false) -> Outcome {
        Outcome(errand, wasStopped: wasStopped, ends: end.map { ["c": $0] } ?? [:])
    }

    @Test func gotItNeedsTheirOwnSentence() {
        #expect(outcome(errand(.gotIt), .saidGoodbye) == .gotIt)
        #expect(errand(.gotIt).headline(.gotIt) == "One left.")
        let unproved = errand(.gotIt, proof: nil)
        #expect(outcome(unproved, .saidGoodbye) == .nobodyCouldSay)
        #expect(unproved.headline(.nobodyCouldSay) == "It is not clear what came out")
    }

    @Test(arguments: [
        (Ending.nobodyCouldSay, CallEnd.youHungUp, Outcome.youHungUp), (.nobodyCouldSay, .noPhone, .noPhone), (.nobodyCouldSay, .noMoney, .noMoney),
        (.nobodyCouldSay, .theyHungUp, .nobodyCouldSay), (.nobodyPickedUp, .noAnswer, .nobodyPickedUp), (.theySaidNo, .youHungUp, .theySaidNo),
        (nil, .tooLong, .tooLong), (nil, .noAnswer, .nobodyPickedUp), (nil, .failed, .brokeOff), (nil, nil, .brokeOff), (nil, .theyHungUp, .nobodyCouldSay),
    ] as [(Ending?, CallEnd?, Outcome)])
    func theEndOfTheCallSaysTheRest(ending: Ending?, end: CallEnd?, says: Outcome) {
        #expect(outcome(errand(ending), end) == says)
        #expect(!says.words.isEmpty)
    }

    @Test func whoHungUpReadsThat() {
        let stopped = errand(.nobodyCouldSay, answer: "You hung up.")
        #expect(outcome(stopped, nil, wasStopped: true) == .youHungUp)
        #expect(stopped.headline(.youHungUp) == "You ended the call")
        #expect(errand(nil, answer: nil).headline(.brokeOff) == "The call broke off")
    }
}
