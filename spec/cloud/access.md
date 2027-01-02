# Accounts and Keys

An account is one person, known by an email address. Signing in needs no account at another company: a code of eight letters and digits by email, or a passkey after that.

## Story: Open an account and keep my keys to myself

> As a customer, I want to sign in with a code from my email or a passkey, make keys for my agents and take any key away at once, so that nobody else can use my money or my Bluebox.

### A code works once, for ten minutes and at most five tries, and new accounts open only while sign-ups are open

One page signs a person up and in. It is called "Sign up or sign in" while new accounts open, and "Sign in" while they are closed. From there a person arrives at their calls, unless one of our own pages sent them and waits for them. While sign-ups are closed only people who already have an account, people whom the owner let in, and the owner of the service can sign in. The page says the same thing in every case, so nobody can learn who has an account. The code goes only to the address that asked. It has eight letters and digits, so nobody can guess it. There is a limit on codes for each mailbox, however its address is written, for each visitor, for new people together and for everybody together, and the owner is told when one of the last two is reached.

```quint
type CodeStatus = CodeOpen | CodeUsed | CodeDead

type SignInCode = {
  email: str,
  tries: int,
  status: CodeStatus,
  expiresAt: int
}

type KeyKind = ApiKey | MacKey | Passkey | BoxKey

type KeyRecord = {
  kind: KeyKind,
  account: str,
  live: bool
}

type Access = {
  clock: int,
  signupsOpen: bool,
  accounts: Set[str],
  codeIds: Set[str],
  codes: str -> SignInCode,
  keyIds: Set[str],
  keys: str -> KeyRecord,
  inLine: Set[str],
  invited: Set[str]
}

pure val ownerEmail = "owner@example.com"
pure val codeSeconds = 600
pure val codeTries = 5

pure val initial: Access = {
  clock: 1,
  signupsOpen: false,
  accounts: Set(),
  codeIds: Set(),
  codes: Map(),
  keyIds: Set(),
  keys: Map(),
  inLine: Set(),
  invited: Set()
}

pure val noCode: SignInCode = { email: "", tries: 0, status: CodeDead, expiresAt: 0 }
pure val noKey: KeyRecord = { kind: ApiKey, account: "", live: false }

pure val codeIdValues = Set("code-1", "code-2")
pure val emailValues = Set("owner@example.com", "ann@example.com", "")
pure val accountValues = Set("owner@example.com", "ann@example.com")
pure val keyIdValues = Set("key-1", "key-2")
pure val nextClockValues = Set(1, 2, 601, 602)

pure def codeOf(s: Access, codeId: str): SignInCode = s.codes.getOr(codeId, noCode)
pure def keyOf(s: Access, keyId: str): KeyRecord = s.keys.getOr(keyId, noKey)

pure def mayEnter(s: Access, email: str): bool =
  s.accounts.contains(email) or s.signupsOpen or s.invited.contains(email) or email == ownerEmail

pure def canSetSignups(s: Access, signupsOpen: bool): bool = signupsOpen != s.signupsOpen
pure def setSignups(s: Access, signupsOpen: bool): Access = { ...s, signupsOpen: signupsOpen }

pure def canAskCode(s: Access, codeId: str, email: str): bool =
  codeId != "" and email != "" and not(s.codeIds.contains(codeId)) and mayEnter(s, email)

pure def askCode(s: Access, codeId: str, email: str): Access =
  {
    ...s,
    codeIds: s.codeIds.union(Set(codeId)),
    codes: s.codes.put(codeId, {
      email: email,
      tries: 0,
      status: CodeOpen,
      expiresAt: s.clock + codeSeconds
    })
  }

pure def canTryCode(s: Access, codeId: str, right: bool, agreed: bool): bool = {
  val code = codeOf(s, codeId)
  s.codeIds.contains(codeId) and
  code.status == CodeOpen and
  code.expiresAt > s.clock and
  mayEnter(s, code.email) and
  (right implies (agreed or s.accounts.contains(code.email)))
}

pure def tryCode(s: Access, codeId: str, right: bool, agreed: bool): Access = {
  val code = codeOf(s, codeId)
  if (right)
    {
      ...s,
      codes: s.codes.put(codeId, { ...code, status: CodeUsed }),
      accounts: s.accounts.union(Set(code.email)),
      inLine: s.inLine.exclude(Set(code.email)),
      invited: s.invited.exclude(Set(code.email))
    }
  else
    {
      ...s,
      codes: s.codes.put(codeId, {
        ...code,
        tries: code.tries + 1,
        status: if (code.tries + 1 >= codeTries) CodeDead else CodeOpen
      })
    }
}

pure def canAdvanceClock(s: Access, nextClock: int): bool = nextClock > s.clock
pure def advanceClock(s: Access, nextClock: int): Access = { ...s, clock: nextClock }

pure def alwaysACodeIsTriedAtMostFiveTimes(s: Access): bool =
  s.clock > 0 and
  s.codeIds.forall(id =>
    codeOf(s, id).email != "" and
    codeOf(s, id).tries >= 0 and
    codeOf(s, id).tries <= codeTries and
    (codeOf(s, id).status == CodeOpen implies codeOf(s, id).tries < codeTries)
  )

pure def stepAUsedOrDeadCodeStaysThatWay(before: Access, after: Access): bool =
  before.codeIds.forall(id =>
    after.codeIds.contains(id) and
    codeOf(after, id).email == codeOf(before, id).email and
    (codeOf(before, id).status != CodeOpen implies codeOf(after, id).status == codeOf(before, id).status)
  )

pure def stepAnAccountOpensOnlyWithACodeAndOpenSignups(before: Access, via: str, after: Access): bool =
  before.accounts.forall(a => after.accounts.contains(a)) and
  after.accounts.forall(a =>
    before.accounts.contains(a) or
    (via == "tryCode" and (before.signupsOpen or before.invited.contains(a) or a == ownerEmail))
  )

pure def sometimesTheOwnerSignsInWhileSignupsAreClosed(s: Access): bool =
  not(s.signupsOpen) and s.accounts.contains(ownerEmail)

pure def sometimesFiveWrongTriesEndACode(s: Access): bool =
  s.codeIds.exists(id => codeOf(s, id).status == CodeDead)

pure val eval_witness_sometimesTheOwnerSignsInWhileSignupsAreClosed = (
  ("askCode", "code-1", "owner@example.com"),
  ("tryCode", "code-1", true, true)
)

pure val eval_witness_sometimesFiveWrongTriesEndACode = (
  ("askCode", "code-1", "owner@example.com"),
  ("tryCode", "code-1", false, false),
  ("tryCode", "code-1", false, false),
  ("tryCode", "code-1", false, false),
  ("tryCode", "code-1", false, false),
  ("tryCode", "code-1", false, false)
)
```

### An address stands in line once, and only the owner lets somebody in while sign-ups are closed

Who wants to come later leaves an email address, and nothing else. The answer is the same for every address, so nobody learns who is in line or who has an account. An address that is already in line, was let in, or has an account is not written down a second time.

The owner page shows how many people are in line. One press lets the ten in who have waited longest. The owner can also type an address and invite somebody who never stood in line. Both open an account while sign-ups are closed, for this address only. While everything is stopped, or payments are still tests, nobody can be let in, and an invitation waits.

Who is let in gets one mail and never a second one. It is tried again every five minutes until it went out. It says that it is their turn, and it has a link that takes the address away. Until then nobody in line gets a mail, except when they ask for that link on the page. A link takes the address away at once, for somebody who waits and for somebody who was let in. It works only from the mailbox itself, and only the newest one works. When the account opens, the address leaves the line by itself. Who neither comes nor leaves is taken off the list a year after getting in line, or a year after being let in.

```quint
pure val letInAtOnce = 10
pure val lineKeptSeconds = 31536000

pure val waitedSecondsValues = Set(0, 31535999, 31536000)

pure def staysInLine(waitedSeconds: int): bool = waitedSeconds < lineKeptSeconds

pure def lawNoAddressIsKeptForEver(waitedSeconds: int): bool =
  waitedSeconds >= lineKeptSeconds implies not(staysInLine(waitedSeconds))

pure def isKnown(s: Access, email: str): bool =
  s.accounts.contains(email) or s.inLine.contains(email) or s.invited.contains(email)

pure def canGetInLine(s: Access, email: str): bool = email != "" and not(isKnown(s, email))
pure def getInLine(s: Access, email: str): Access = { ...s, inLine: s.inLine.union(Set(email)) }

pure def canLetIn(s: Access, email: str): bool =
  email != "" and not(s.accounts.contains(email)) and not(s.invited.contains(email))
pure def letIn(s: Access, email: str): Access =
  { ...s, inLine: s.inLine.exclude(Set(email)), invited: s.invited.union(Set(email)) }

pure def canLeaveLine(s: Access, email: str): bool = s.inLine.contains(email) or s.invited.contains(email)
pure def leaveLine(s: Access, email: str): Access =
  { ...s, inLine: s.inLine.exclude(Set(email)), invited: s.invited.exclude(Set(email)) }

pure def alwaysAnAddressStandsInOnePlace(s: Access): bool =
  s.inLine.forall(e => e != "" and not(s.invited.contains(e)) and not(s.accounts.contains(e))) and
  s.invited.forall(e => e != "" and not(s.accounts.contains(e)))

pure def stepOnlyTheOwnerLetsSomebodyIn(before: Access, via: str, after: Access): bool =
  after.invited.forall(e => before.invited.contains(e) or via == "letIn")

pure def sometimesSomebodyComesInWhileSignupsAreClosed(s: Access): bool =
  not(s.signupsOpen) and s.accounts.contains("ann@example.com")

pure val eval_witness_sometimesSomebodyComesInWhileSignupsAreClosed = (
  ("getInLine", "ann@example.com"),
  ("letIn", "ann@example.com"),
  ("askCode", "code-1", "ann@example.com"),
  ("tryCode", "code-1", true, true)
)
```

### An account opens only after one yes to being 18 and to the terms

After the right code, and before the account opens, the page shows one line to tick: "I am 18 or older and I agree to the terms and the privacy page." Without it no account is made, nothing is written down, and the code still works. The service keeps the day of the yes and the version of the words. The page sends the version that it showed, and a yes to other words does not count.

The question comes once. It comes again only at the next sign-in after the words got a new version. An account that said yes before goes on working until then, so nobody is stopped in the middle of a call.

```quint
pure val agreedVersionValues = Set(0, 1, 2)
pure val shownVersionValues = Set(0, 1, 2)
pure val wordsVersionValues = Set(1, 2)

pure def mustAgree(agreedVersion: int, wordsVersion: int): bool = agreedVersion != wordsVersion
pure def yesCounts(shownVersion: int, wordsVersion: int): bool = shownVersion == wordsVersion

pure def lawNobodyNewComesInWithoutTheYes(wordsVersion: int): bool =
  wordsVersion > 0 implies mustAgree(0, wordsVersion)

pure def lawNobodyIsAskedTwiceForTheSameWords(wordsVersion: int): bool =
  not(mustAgree(wordsVersion, wordsVersion))

pure def lawAYesToOtherWordsDoesNotCount(shownVersion: int, wordsVersion: int): bool =
  shownVersion != wordsVersion implies not(yesCounts(shownVersion, wordsVersion))
```

### When no more sign-in mails go out, the page says so and shows the line

The service sends at most 200 sign-in mails a day to people without an account and 1,000 in all, so that nobody can use it to flood mailboxes. Somebody who was let in is no stranger and counts only to the 1,000. When the 200 are used up, people with an account still get their code. When the 1,000 are used up, or the company that sends our mails does not take them, nobody does. Then a passkey still works.

The page says this before somebody asks for a code, and again in the answer to it. It says the same to everybody, so it tells nothing about one address. Whoever is new can get in line right there.

```quint
type WhoGetsMail = Everybody | PeopleWithAnAccount | Nobody

pure val lettersToNewPeopleADay = 200
pure val lettersADay = 1000

pure val newLettersValues = Set(0, 199, 200)
pure val allLettersValues = Set(0, 200, 999, 1000)

pure def whoGetsMail(newLetters: int, allLetters: int, mailIsBroken: bool): WhoGetsMail =
  if (mailIsBroken or allLetters >= lettersADay) Nobody
  else if (newLetters >= lettersToNewPeopleADay) PeopleWithAnAccount
  else Everybody

pure def lawNobodyWaitsForAMailThatDoesNotCome(newLetters: int, allLetters: int): bool =
  whoGetsMail(newLetters, allLetters, true) == Nobody and
  whoGetsMail(newLetters, lettersADay, false) == Nobody

pure def lawManyNewPeopleShutNobodyOut(newLetters: int, allLetters: int): bool =
  allLetters < lettersADay implies whoGetsMail(newLetters, allLetters, false) != Nobody
```

### A key belongs to one account for ever and never works again once it is removed

This covers the keys agents use, passkeys, and the key a person's own computer uses to connect a link. A key is shown once when it is made. The service keeps only its SHA-256 hash. A person's own Mac gets its key without anybody copying one. The program on the Mac keeps a secret and shows our page only the hash of it. The signed-in person says on the page that this is their Mac, and the page hands a short code of ten letters and digits, which belongs to this hash, back to the program on the same Mac. The page never shows the code. The program trades the code and its secret for a new key and says whose account it is. Without the secret the code is worth nothing. It works once, for ten minutes, and a new code, signing out everywhere or closing the account ends it. That key stands in the list like the others and can be removed at once. It is the only kind of key that counts as the person's own Mac, which may also [look after their voices](./voices.md). A key that was shown on a page to be copied never becomes one. Making a key, asking for such a code or adding a passkey needs a sign-in from the last hour, so a stolen session cannot make a way in that lasts. A sign-in or a key is looked at when the whole request has arrived, not when it began. So a request that waits halfway does nothing once its key was removed or its person signed out. With a key a program can also read how much money is left, which plan with calls is open and until when it is paid, and whether the [free call](./free.md) is still there. Only the person's own Mac also reads the email address of the account. Reading that changes nothing and costs nothing.

```quint
pure def canMakeKey(s: Access, keyId: str, account: str): bool =
  keyId != "" and not(s.keyIds.contains(keyId)) and s.accounts.contains(account)

pure def makeKey(s: Access, keyId: str, kind: KeyKind, account: str): Access =
  {
    ...s,
    keyIds: s.keyIds.union(Set(keyId)),
    keys: s.keys.put(keyId, { kind: kind, account: account, live: true })
  }

pure def canRemoveKey(s: Access, keyId: str): bool =
  s.keyIds.contains(keyId) and keyOf(s, keyId).live

pure def removeKey(s: Access, keyId: str): Access =
  { ...s, keys: s.keys.put(keyId, { ...keyOf(s, keyId), live: false }) }

pure val freshSeconds = 3600
pure val signedInAtValues = Set(0, 1, 1000)
pure val nowValues = Set(0, 1, 3600, 3601, 5000)

pure def isFresh(signedInAt: int, now: int): bool =
  signedInAt <= now and now < signedInAt + freshSeconds

pure def lawAnOldSignInMakesNoKey(signedInAt: int, now: int): bool =
  now >= signedInAt + freshSeconds implies not(isFresh(signedInAt, now))

pure def keyOpens(s: Access, keyId: str, kind: KeyKind, account: str): bool = {
  val key = keyOf(s, keyId)
  s.keyIds.contains(keyId) and key.live and key.kind == kind and key.account == account
}

pure def isOwnMac(s: Access, keyId: str, account: str): bool = keyOpens(s, keyId, MacKey, account)

pure def stepACopiedKeyNeverBecomesTheOwnMac(before: Access, after: Access): bool =
  before.keyIds.forall(id =>
    isOwnMac(after, id, keyOf(after, id).account) implies isOwnMac(before, id, keyOf(after, id).account)
  )

pure def alwaysEveryKeyBelongsToAnAccount(s: Access): bool =
  s.keyIds.forall(id => id != "" and s.accounts.contains(keyOf(s, id).account))

pure def stepAKeyNeverChangesHandsOrComesBack(before: Access, after: Access): bool =
  before.keyIds.forall(id =>
    after.keyIds.contains(id) and
    keyOf(after, id).account == keyOf(before, id).account and
    keyOf(after, id).kind == keyOf(before, id).kind and
    (not(keyOf(before, id).live) implies not(keyOf(after, id).live))
  )

pure def sometimesAKeyIsRemoved(s: Access): bool =
  s.keyIds.exists(id => not(keyOf(s, id).live))

pure def sometimesAMacIsConnected(s: Access): bool = s.keyIds.exists(id => isOwnMac(s, id, ownerEmail))

pure val eval_witness_sometimesAMacIsConnected = (
  ("askCode", "code-1", "owner@example.com"),
  ("tryCode", "code-1", true, true),
  ("makeKey", "key-1", MacKey, "owner@example.com")
)

pure val eval_witness_sometimesAKeyIsRemoved = (
  ("askCode", "code-1", "owner@example.com"),
  ("tryCode", "code-1", true, true),
  ("makeKey", "key-1", ApiKey, "owner@example.com"),
  ("removeKey", "key-1")
)
```
