// spec/mac/index.md, "Story: Get this Mac ready without Terminal"
import Foundation
import Testing

@testable import BlueboxKit

@Suite struct TheAnswerAboutTheAccount {
    private func read(_ status: Int, _ json: String) -> SetUpFacts.Account { Home.readSetUpAccount(status: status, data: Data(json.utf8)) }

    @Test func aPlanIsTheOnlyTick() {
        #expect(read(200, #"{"plan":"Starter","minutesLeft":87,"renewsAt":1800000000000,"endsAt":null,"email":"ann@example.com"}"#) == .paid)
        #expect(read(200, #"{"plan":null,"minutesLeft":0,"renewsAt":null,"endsAt":null,"email":"ann@example.com"}"#) == .noPlan)
        #expect(read(200, #"{"plan":null,"minutesLeft":null,"renewsAt":null,"endsAt":null,"email":null}"#) == .signedOut)
    }

    @Test func aRefusalSaysWhatIsMissingAndSilenceIsNotSignedOut() {
        #expect(read(409, #"{"ok":false,"error":"SIGN_IN","message":"x"}"#) == .signedOut)
        #expect(read(409, #"{"ok":false,"error":"NO_KEY","message":"x"}"#) == .signedOut)
        #expect(read(409, #"{"ok":false,"error":"NO_PLAN","message":"x"}"#) == .noPlan)
        #expect(read(409, #"{"ok":false,"error":"NO_ANSWER","message":"x"}"#) == .noAnswer)
        #expect(read(500, "nothing") == .noAnswer)
    }
}
