# Human-Confirmed Agent Pairing & Token Lifecycle

Bluebox pairs external agents and MCP clients via a single-use human-approved device pairing flow. Agents may initiate pairing sessions but can never self-approve them; only explicit human confirmation, one click in Bluebox or, from the command line, the computer's own Touch ID or password window, moves a session to `PairApproved`, and both show everything the agent may do then. Collecting an approved session issues a single token whose raw secret stays sealed in `SecretTokenVault` while only its public `tokenId` and `tokenHash` enter public state, terminal pairing and token statuses never revert, and active tokens always remain unexpired relative to the monotonic clock.

## Story: Pair agents through single-use human confirmation without leaking raw tokens

> As a Bluebox operator, I want external agents to pair only after explicit human approval, collect their issued token exactly once without exposing raw token material in public state, and have tokens expire or revoke permanently.

### Pairing sessions and tokens are uniquely indexed, human-approved before collection, single-use, and non-regressing

Every pairing session has a unique non-empty `sessionId` and `userCode` and starts in `PairPending` with a future `expiresAt`. `approvePairing` requires `humanConfirmed == true` on an unexpired `PairPending` session. `collectPairing` transitions an unexpired human-approved `PairApproved` session to `PairCollected`, issues exactly one `TokenActive` token with a unique `tokenId` and public `tokenHash`, and stores the raw `SecretToken` exclusively in `SecretTokenVault`. Expiring or revoking a pending/approved session terminates it permanently; revoking an active token marks it `TokenRevoked`; advancing the monotonic clock expires every pending/approved session and active token whose `expiresAt <= nextClock`.

```quint
type PairingStatus = PairPending | PairApproved | PairCollected | PairExpired | PairRevoked
type TokenStatus = TokenActive | TokenRevoked | TokenExpired

type SecretToken = str
type SecretTokenVault = { tokens: List[SecretToken] }

type PairingSession = {
  sessionId: str,
  userCode: str,
  clientName: str,
  humanApproved: bool,
  status: PairingStatus,
  expiresAt: int,
  tokenId: str
}

type IssuedToken = {
  tokenId: str,
  sessionId: str,
  tokenHash: str,
  status: TokenStatus,
  expiresAt: int
}

type PairingState = {
  clock: int,
  sessionIds: Set[str],
  userCodes: Set[str],
  sessions: List[PairingSession],
  tokenIds: Set[str],
  tokens: List[IssuedToken],
  vault: SecretTokenVault
}

pure val emptyTokenVault: SecretTokenVault = { tokens: List() }

pure val initial: PairingState = {
  clock: 1,
  sessionIds: Set(),
  userCodes: Set(),
  sessions: List(),
  tokenIds: Set(),
  tokens: List(),
  vault: emptyTokenVault
}

pure val emptyPairing: PairingSession = {
  sessionId: "",
  userCode: "",
  clientName: "",
  humanApproved: false,
  status: PairExpired,
  expiresAt: 0,
  tokenId: ""
}

pure val emptyToken: IssuedToken = {
  tokenId: "",
  sessionId: "",
  tokenHash: "",
  status: TokenExpired,
  expiresAt: 0
}

pure val sessionIdValues = Set("pair-1", "pair-2", "")
pure val userCodeValues = Set("BLUE-101", "BLUE-202", "")
pure val clientNameValues = Set("mcp-client", "eliza-agent", "")
pure val tokenIdValues = Set("tok-1", "tok-2", "")
pure val tokenHashValues = Set("sha256-tok-1", "sha256-tok-2", "")
pure val secretTokenValues = Set("bbx-secret-1", "bbx-secret-2")
pure val expiresAtValues = Set(0, 2, 4, 6)
pure val tokenExpiresAtValues = Set(0, 3, 5, 8)
pure val nextClockValues = Set(1, 2, 4, 6)

pure def findPairing(sessions: List[PairingSession], sessionId: str): PairingSession =
  sessions.select(p => p.sessionId == sessionId).nthOr(0, emptyPairing)

pure def findToken(tokens: List[IssuedToken], tokenId: str): IssuedToken =
  tokens.select(t => t.tokenId == tokenId).nthOr(0, emptyToken)

pure def isTerminalPairing(status: PairingStatus): bool =
  status == PairCollected or status == PairExpired or status == PairRevoked

pure def isTerminalToken(status: TokenStatus): bool =
  status == TokenRevoked or status == TokenExpired

pure def pairingApprovalPermitted(status: PairingStatus, humanConfirmed: bool, expiresAt: int, clock: int): bool =
  status == PairPending and humanConfirmed and expiresAt > clock

pure def pairingCollectionPermitted(status: PairingStatus, humanApproved: bool, expiresAt: int, clock: int): bool =
  status == PairApproved and humanApproved and expiresAt > clock

pure def canStartPairing(
  s: PairingState,
  sessionId: str,
  userCode: str,
  clientName: str,
  expiresAt: int
): bool =
  sessionId != "" and
  userCode != "" and
  clientName != "" and
  expiresAt > s.clock and
  not(s.sessionIds.contains(sessionId)) and
  not(s.userCodes.contains(userCode))

pure def startPairing(
  s: PairingState,
  sessionId: str,
  userCode: str,
  clientName: str,
  expiresAt: int
): PairingState =
  {
    ...s,
    sessionIds: s.sessionIds.union(Set(sessionId)),
    userCodes: s.userCodes.union(Set(userCode)),
    sessions: s.sessions.append({
      sessionId: sessionId,
      userCode: userCode,
      clientName: clientName,
      humanApproved: false,
      status: PairPending,
      expiresAt: expiresAt,
      tokenId: ""
    })
  }

pure def canApprovePairing(s: PairingState, sessionId: str, humanConfirmed: bool): bool = {
  val p = findPairing(s.sessions, sessionId)
  s.sessionIds.contains(sessionId) and
  pairingApprovalPermitted(p.status, humanConfirmed, p.expiresAt, s.clock)
}

pure def approvePairing(s: PairingState, sessionId: str, humanConfirmed: bool): PairingState =
  {
    ...s,
    sessions: s.sessions.listMap(p =>
      if (p.sessionId == sessionId) { ...p, humanApproved: true, status: PairApproved } else p
    )
  }

pure def canCollectPairing(
  s: PairingState,
  sessionId: str,
  tokenId: str,
  tokenHash: str,
  tokenExpiresAt: int
): bool = {
  val p = findPairing(s.sessions, sessionId)
  s.sessionIds.contains(sessionId) and
  pairingCollectionPermitted(p.status, p.humanApproved, p.expiresAt, s.clock) and
  tokenId != "" and
  tokenHash != "" and
  not(s.tokenIds.contains(tokenId)) and
  tokenExpiresAt > s.clock
}

pure def collectPairing(
  s: PairingState,
  sessionId: str,
  tokenId: str,
  tokenHash: str,
  secretToken: SecretToken,
  tokenExpiresAt: int
): PairingState =
  {
    ...s,
    sessions: s.sessions.listMap(p =>
      if (p.sessionId == sessionId) { ...p, status: PairCollected, tokenId: tokenId } else p
    ),
    tokenIds: s.tokenIds.union(Set(tokenId)),
    tokens: s.tokens.append({
      tokenId: tokenId,
      sessionId: sessionId,
      tokenHash: tokenHash,
      status: TokenActive,
      expiresAt: tokenExpiresAt
    }),
    vault: { tokens: s.vault.tokens.append(secretToken) }
  }

pure def canExpirePairing(s: PairingState, sessionId: str): bool = {
  val p = findPairing(s.sessions, sessionId)
  s.sessionIds.contains(sessionId) and (p.status == PairPending or p.status == PairApproved)
}

pure def expirePairing(s: PairingState, sessionId: str): PairingState =
  {
    ...s,
    sessions: s.sessions.listMap(p =>
      if (p.sessionId == sessionId) { ...p, status: PairExpired } else p
    )
  }

pure def canRevokePairing(s: PairingState, sessionId: str): bool = {
  val p = findPairing(s.sessions, sessionId)
  s.sessionIds.contains(sessionId) and (p.status == PairPending or p.status == PairApproved)
}

pure def revokePairing(s: PairingState, sessionId: str): PairingState =
  {
    ...s,
    sessions: s.sessions.listMap(p =>
      if (p.sessionId == sessionId) { ...p, status: PairRevoked } else p
    )
  }

pure def canRevokeToken(s: PairingState, tokenId: str): bool =
  s.tokenIds.contains(tokenId) and findToken(s.tokens, tokenId).status == TokenActive

pure def revokeToken(s: PairingState, tokenId: str): PairingState =
  {
    ...s,
    tokens: s.tokens.listMap(t =>
      if (t.tokenId == tokenId) { ...t, status: TokenRevoked } else t
    )
  }

pure def canAdvanceClock(s: PairingState, nextClock: int): bool =
  nextClock > s.clock

pure def advanceClock(s: PairingState, nextClock: int): PairingState =
  {
    ...s,
    clock: nextClock,
    sessions: s.sessions.listMap(p =>
      if ((p.status == PairPending or p.status == PairApproved) and p.expiresAt <= nextClock)
        { ...p, status: PairExpired }
      else p
    ),
    tokens: s.tokens.listMap(t =>
      if (t.status == TokenActive and t.expiresAt <= nextClock)
        { ...t, status: TokenExpired }
      else t
    )
  }

pure def alwaysSessionIdsAreUniqueAndHumanGated(s: PairingState): bool =
  s.clock > 0 and
  s.sessions.every(p =>
    p.sessionId != "" and
    p.clientName != "" and
    s.sessionIds.contains(p.sessionId) and
    s.sessions.select(other => other.sessionId == p.sessionId).length() == 1 and
    (p.status == PairPending implies (not(p.humanApproved) and p.tokenId == "" and p.expiresAt > s.clock)) and
    (p.status == PairApproved implies (p.humanApproved and p.tokenId == "" and p.expiresAt > s.clock)) and
    (p.status == PairCollected implies (p.humanApproved and p.tokenId != "")) and
    ((p.status == PairExpired or p.status == PairRevoked) implies p.tokenId == "")
  ) and
  s.sessionIds.forall(id => s.sessions.some(p => p.sessionId == id))

pure def alwaysUserCodesAreUnique(s: PairingState): bool =
  s.sessions.every(p =>
    p.userCode != "" and
    s.userCodes.contains(p.userCode) and
    s.sessions.select(other => other.userCode == p.userCode).length() == 1
  )

pure def alwaysTokenIdsAreUniqueAndUnexpired(s: PairingState): bool =
  s.tokens.every(t =>
    t.tokenId != "" and
    t.sessionId != "" and
    t.tokenHash != "" and
    s.tokenIds.contains(t.tokenId) and
    s.sessionIds.contains(t.sessionId) and
    s.tokens.select(other => other.tokenId == t.tokenId).length() == 1 and
    findPairing(s.sessions, t.sessionId).status == PairCollected and
    findPairing(s.sessions, t.sessionId).tokenId == t.tokenId and
    (t.status == TokenActive implies t.expiresAt > s.clock)
  ) and
  s.tokenIds.forall(id => s.tokens.some(t => t.tokenId == id))

pure def alwaysSingleCollectionPerSession(s: PairingState): bool =
  s.tokens.every(t =>
    s.tokens.select(other => other.sessionId == t.sessionId).length() == 1
  )

pure def stepClockAndTerminalPairingMonotonic(before: PairingState, after: PairingState): bool =
  after.clock >= before.clock and
  before.sessions.every(p =>
    isTerminalPairing(p.status) implies (
      findPairing(after.sessions, p.sessionId).status == p.status and
      findPairing(after.sessions, p.sessionId).tokenId == p.tokenId
    )
  ) and
  before.tokens.every(t =>
    isTerminalToken(t.status) implies findToken(after.tokens, t.tokenId).status == t.status
  )

pure def lawAgentsNeverSelfApprovePairing(status: PairingStatus, expiresAt: int, clock: int): bool =
  not(pairingApprovalPermitted(status, false, expiresAt, clock))

pure def lawUnapprovedPairingCannotCollect(status: PairingStatus, expiresAt: int, clock: int): bool =
  not(pairingCollectionPermitted(status, false, expiresAt, clock))

pure def lawCollectedPairingCannotCollectAgain(humanApproved: bool, expiresAt: int, clock: int): bool =
  not(pairingCollectionPermitted(PairCollected, humanApproved, expiresAt, clock))

pure def sometimesPairingCollectedAndTokenRevoked(s: PairingState): bool =
  s.sessions.some(p => p.status == PairCollected and p.humanApproved) and
  s.tokens.some(t => t.status == TokenRevoked)

pure def sometimesTokenExpiresOnClockAdvance(s: PairingState): bool =
  s.tokens.some(t => t.status == TokenExpired)

pure def sometimesPairingExpiredAndRevoked(s: PairingState): bool =
  s.sessions.some(p => p.status == PairExpired) and
  s.sessions.some(p => p.status == PairRevoked)

pure val eval_witness_sometimesPairingCollectedAndTokenRevoked = (
  ("startPairing", "pair-1", "BLUE-101", "mcp-client", 4),
  ("approvePairing", "pair-1", true),
  ("collectPairing", "pair-1", "tok-1", "sha256-tok-1", "bbx-secret-1", 5),
  ("revokeToken", "tok-1")
)

pure val eval_witness_sometimesTokenExpiresOnClockAdvance = (
  ("startPairing", "pair-1", "BLUE-101", "mcp-client", 4),
  ("approvePairing", "pair-1", true),
  ("collectPairing", "pair-1", "tok-1", "sha256-tok-1", "bbx-secret-1", 3),
  ("advanceClock", 4)
)

pure val eval_witness_sometimesPairingExpiredAndRevoked = (
  ("startPairing", "pair-1", "BLUE-101", "mcp-client", 4),
  ("expirePairing", "pair-1"),
  ("startPairing", "pair-2", "BLUE-202", "eliza-agent", 6),
  ("revokePairing", "pair-2")
)
```

### An AI app is connected with one click in Bluebox, and stays connected until the person takes it back

Bluebox shows the AI apps it finds on this computer, and the person presses Connect next to one. An app that asks by itself is shown with its name, the same short code that the app shows, and what it may do then, and the person presses Connect there. That one click is all: there is nothing to copy. From then on it may find places, [start calls](../policy/), follow them and hang up when its person asks for it, without a question for each call. It stays connected until the person takes it back. An app with a key of its own loses it at once. An app on this computer that is still open loses it when it is closed. A program that was not connected gets no key, and without a key the address of Bluebox starts no call for anybody.

```quint
pure val connectedSeconds = 315360000
pure val sinceConnectedValues = Set(0, 2592000, 315359999)

pure def appMayCall(status: TokenStatus, sinceConnected: int): bool =
  status == TokenActive and sinceConnected < connectedSeconds

pure def lawAConnectedAppIsNotAskedAgainAfterAMonth(sinceConnected: int): bool =
  (sinceConnected >= 0 and sinceConnected <= 2592000) implies appMayCall(TokenActive, sinceConnected)

pure def lawTakingItBackEndsItAtOnce(sinceConnected: int): bool =
  not(appMayCall(TokenRevoked, sinceConnected))
```
