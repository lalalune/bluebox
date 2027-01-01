// spec/call/errand.md, "Story: Say who, what and go, and read one answer / A wish is read by the brain and checked by code, and at most one question comes back"
import Foundation

public struct Wish: Codable, Equatable, Sendable {
    public var who: String
    public var what: String

    public init(who: String = "", what: String = "") {
        self.who = who
        self.what = what
    }

    var bare: Wish {
        Wish(who: who.trimmingCharacters(in: .whitespacesAndNewlines), what: what.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    public var isEmpty: Bool { bare == Wish() }
}

public struct Place: Equatable, Identifiable, Sendable {
    public let name: String
    public let number: String
    public let street: String?
    public let town: String?

    public init(name: String, number: String, street: String? = nil, town: String? = nil) {
        self.name = name
        self.number = number
        self.street = street
        self.town = town
    }

    public var id: String { "\(number) \(name)" }
}

/// All that a person sees before the one yes: whom it calls, what it asks and what it says first.
public struct Check: Equatable, Sendable {
    public let wishId: String
    public let places: [Place]
    public let task: String
    public let says: String
    public let mayTell: [String]
    public let calledFor: String

    public var who: String { inOneLine(places.map(\.name)) }
}

public struct Choice: Equatable, Sendable {
    public let wishId: String
    public let found: [Place]
}

public struct Question: Equatable, Sendable {
    public enum Kind: String, Sendable {
        case number
        case name
        case text
    }

    public let wishId: String
    public let words: String
    public let kind: Kind
}

public struct Refusal: Equatable, Sendable {
    public let reason: String
    public let instead: String?
}

public enum WishAnswer: Equatable, Sendable {
    case ready(Check)
    case choose(Choice)
    case ask(Question)
    case no(Refusal)
}

let mostPlaces = 5

/// What is not whole is not shown: a row that is left out would hide a number, or make a pick mean another place.
public func readWishAnswer(_ data: Data) throws -> WishAnswer {
    let answer = try Fields(data)
    func places(_ name: String) throws -> [Place] {
        let places = answer.rows(name).map { Place(name: $0.text("name"), number: $0.text("number"), street: $0.textIfAny("street"), town: $0.textIfAny("town")) }
        guard (1...mostPlaces).contains(places.count), places.allSatisfy({ !$0.name.isEmpty && !$0.number.isEmpty }) else { throw NotUnderstood() }
        return places
    }
    func isThere(_ words: String...) throws {
        if words.contains("") { throw NotUnderstood() }
    }
    let wishId = answer.text("wishId")
    switch answer.text("state") {
    case "ready":
        let check = try Check(
            wishId: wishId,
            places: places("places"),
            task: answer.text("task"),
            says: answer.text("says"),
            mayTell: answer.texts("mayTell"),
            calledFor: answer.text("calledFor")
        )
        try isThere(wishId, check.task, check.says)
        // spec/console/calls.md: no call hides that it is an AI.
        guard check.says.range(of: #"\bAI\b"#, options: .regularExpression) != nil else { throw NotUnderstood() }
        return .ready(check)
    case "choose":
        try isThere(wishId)
        return try .choose(Choice(wishId: wishId, found: places("found")))
    case "ask":
        let question = Question(wishId: wishId, words: answer.text("question"), kind: Question.Kind(rawValue: answer.text("kind")) ?? .text)
        try isThere(wishId, question.words)
        return .ask(question)
    case "no":
        try isThere(answer.text("reason"))
        return .no(Refusal(reason: answer.text("reason"), instead: answer.textIfAny("instead")))
    default:
        throw NotUnderstood()
    }
}

func inOneLine(_ names: [String]) -> String {
    guard let last = names.last, names.count > 1 else { return names.first ?? "" }
    return "\(names.dropLast().joined(separator: ", ")) and \(last)"
}
