# Links to a Bluebox of Your Own

A link lets an online agent reach the Bluebox on your own computer through one web address. Your computer opens the connection, so it opens no port. The hosted service passes agent requests along and keeps no text or sound from them. Both ends follow these rules: the hosted service before it passes a request, and your own Bluebox again before it answers.

## Story: Reach my own Bluebox from an online agent

> As a person with Bluebox on my own computer, I want an online agent to use it through one address that I can close at any time, so that I need no tunnel and never open my console to strangers.

### Dialing, voice copying and contacts never pass a link, and the rest is chosen on the person's own computer

These are the permissions agents already ask Bluebox for. Voice lists, speaking, transcribing and practice calls start allowed. Preparing a call, talking in a live call and reading the safety settings pass only after the person allows them on their own computer. Seeing the state of a call goes with preparing calls, and ending a call goes with talking in one. Dialing a call, copying a voice and reading contacts never pass, whatever was allowed and whatever the safety settings say. So an online agent can never start a real call through a link. Only the person, or an AI app that the person connected on their own computer, can.

```quint
type Permission =
  | VoiceRead
  | VoiceSpeak
  | VoiceTranscribe
  | CallRehearse
  | CallPrepare
  | CallRelay
  | PolicyRead
  | CallDial
  | VoiceClone
  | ContactsRead

pure def neverPasses(permission: Permission): bool =
  permission == CallDial or permission == VoiceClone or permission == ContactsRead

pure def startsAllowed(permission: Permission): bool =
  permission == VoiceRead or permission == VoiceSpeak or permission == VoiceTranscribe or permission == CallRehearse

pure def needsAllowing(permission: Permission): bool =
  not(neverPasses(permission)) and not(startsAllowed(permission))

pure def lawForbiddenPermissionsAreNeverStartedOrOffered(permission: Permission): bool =
  neverPasses(permission) implies (not(startsAllowed(permission)) and not(needsAllowing(permission)))

pure def lawACallIsNeverDialledThroughALink(permission: Permission): bool =
  permission == CallDial implies neverPasses(permission)
```

### A voice marked private stays on the person's own computer

A copied voice is private unless the person made it public. An agent on a link does not see a private voice in the list of voices, and cannot speak or run a practice call with it. The person's own computer checks this, so the hosted service cannot change it.

```quint
pure def voicePasses(permission: Permission, isPrivate: bool): bool =
  not(neverPasses(permission)) and not(isPrivate)

pure def lawAPrivateVoiceNeverPasses(permission: Permission): bool =
  not(voicePasses(permission, true))
```

### An agent on a link sees only the calls it prepared, and never what was said in them

Calls the person or another agent made do not show over a link: no number, no task, no voice and no words. Of a call it prepared itself an agent sees the number, the task and how it ended. It hears what is said only while the call runs, when the person allowed it to talk in calls. The person's own computer checks this, so the hosted service cannot see the person's own calls either.

```quint
pure val preparedByValues = Set("agent-1", "agent-2", "")

pure def callShows(preparedBy: str, agentId: str): bool =
  agentId != "" and preparedBy == agentId

pure def lawACallOfThePersonNeverShows(agentId: str): bool =
  not(callShows("", agentId))
```

### A request passes only from an agent the person approved, to a connected computer, within the month's limits

The person approves each agent and can remove each one. When too many agents ask at once, the oldest question makes room for the newest, and an approved agent stays. An approval lasts 30 days, then the agent asks again. A key of the same project may use the link too, until the key or its place on the link is removed. A link carries at most 100,000 requests and 10,000 minutes in use a month, then pauses until the next month. A minute counts when an agent uses the link in it, so a computer that only waits uses none. It never bills extra. A removed link stays removed. What it used in the month stays with the account, and the next link starts from there.

```quint
type LinkStatus = LinkOffline | LinkOnline | LinkRemoved

type LinkState = {
  status: LinkStatus,
  allowed: Set[Permission],
  agents: Set[str],
  month: int,
  requests: int,
  minutes: int
}

pure val requestsPerMonth = 100000
pure val minutesPerMonth = 10000

pure val initial: LinkState = {
  status: LinkOffline,
  allowed: Set(VoiceRead, VoiceSpeak, VoiceTranscribe, CallRehearse),
  agents: Set(),
  month: 0,
  requests: 0,
  minutes: 0
}

pure val agentIdValues = Set("agent-1", "agent-2", "")
pure val monthValues = Set(0, 1, 2)
pure val countValues = Set(0, 1, 9999, 10000)
pure val requestsValues = Set(0, 1, 100000, 100001)
pure val minutesValues = Set(0, 1, 10000, 10001)
pure val carriedValues = Set(0, 1, 100000, 200000)
pure val mostValues = Set(0, 10000, 100000)

pure def requestsIn(s: LinkState, month: int): int =
  if (month == s.month) s.requests else 0

pure def minutesIn(s: LinkState, month: int): int =
  if (month == s.month) s.minutes else 0

pure def canConnect(s: LinkState): bool = s.status == LinkOffline

pure def connect(s: LinkState): LinkState = { ...s, status: LinkOnline }

pure def canDisconnect(s: LinkState): bool = s.status == LinkOnline

pure def disconnect(s: LinkState): LinkState = { ...s, status: LinkOffline }

pure def startsWith(carried: int, most: int): int =
  if (carried > most) most else carried

pure def lawACarriedMonthIsNeitherLostNorMadeUp(carried: int, most: int): bool =
  (carried >= 0 and most >= 0) implies (
    startsWith(carried, most) >= 0 and
    startsWith(carried, most) <= most and
    startsWith(carried, most) <= carried and
    (startsWith(carried, most) == carried or startsWith(carried, most) == most)
  )

pure def canStartFrom(s: LinkState, month: int, requests: int, minutes: int): bool =
  s.status == LinkOffline and
  month >= s.month and
  requests >= requestsIn(s, month) and requests <= requestsPerMonth and
  minutes >= minutesIn(s, month) and minutes <= minutesPerMonth

pure def startFrom(s: LinkState, month: int, requests: int, minutes: int): LinkState =
  { ...s, month: month, requests: requests, minutes: minutes }

pure def canAllow(s: LinkState, permission: Permission): bool =
  s.status != LinkRemoved and not(neverPasses(permission)) and not(s.allowed.contains(permission))

pure def allow(s: LinkState, permission: Permission): LinkState =
  { ...s, allowed: s.allowed.union(Set(permission)) }

pure def canDisallow(s: LinkState, permission: Permission): bool =
  s.status != LinkRemoved and s.allowed.contains(permission)

pure def disallow(s: LinkState, permission: Permission): LinkState =
  { ...s, allowed: s.allowed.exclude(Set(permission)) }

pure def canApproveAgent(s: LinkState, agentId: str, humanConfirmed: bool): bool =
  s.status != LinkRemoved and humanConfirmed and agentId != "" and not(s.agents.contains(agentId))

pure def approveAgent(s: LinkState, agentId: str, humanConfirmed: bool): LinkState =
  { ...s, agents: s.agents.union(Set(agentId)) }

pure def canRemoveAgent(s: LinkState, agentId: str): bool =
  s.agents.contains(agentId)

pure def removeAgent(s: LinkState, agentId: str): LinkState =
  { ...s, agents: s.agents.exclude(Set(agentId)) }

pure def canPass(s: LinkState, agentId: str, permission: Permission, month: int): bool =
  s.status == LinkOnline and
  s.agents.contains(agentId) and
  s.allowed.contains(permission) and
  not(neverPasses(permission)) and
  month >= s.month and
  requestsIn(s, month) < requestsPerMonth and
  minutesIn(s, month) < minutesPerMonth

pure def pass(s: LinkState, agentId: str, permission: Permission, month: int): LinkState =
  { ...s, month: month, requests: requestsIn(s, month) + 1, minutes: minutesIn(s, month) }

pure def canCountMinutes(s: LinkState, month: int, count: int): bool =
  s.status == LinkOnline and
  month >= s.month and
  count > 0 and
  minutesIn(s, month) + count <= minutesPerMonth

pure def countMinutes(s: LinkState, month: int, count: int): LinkState =
  { ...s, month: month, requests: requestsIn(s, month), minutes: minutesIn(s, month) + count }

pure def canRemove(s: LinkState): bool = s.status != LinkRemoved

pure def remove(s: LinkState): LinkState =
  { ...s, status: LinkRemoved, allowed: Set(), agents: Set() }

pure def alwaysForbiddenPermissionsAreNeverAllowed(s: LinkState): bool =
  s.allowed.forall(p => not(neverPasses(p)))

pure def alwaysUseStaysInsideTheMonth(s: LinkState): bool =
  s.requests >= 0 and s.requests <= requestsPerMonth and
  s.minutes >= 0 and s.minutes <= minutesPerMonth

pure def alwaysARemovedLinkIsEmpty(s: LinkState): bool =
  s.status == LinkRemoved implies (s.allowed.size() == 0 and s.agents.size() == 0)

pure def stepARemovedLinkStaysRemoved(before: LinkState, after: LinkState): bool =
  before.status == LinkRemoved implies after.status == LinkRemoved

pure def stepOnlyAPersonAddsAnAgent(before: LinkState, via: str, after: LinkState): bool =
  via == "approveAgent" or after.agents.forall(a => before.agents.contains(a))

pure def stepNothingPassesWhileOffline(before: LinkState, via: str, after: LinkState): bool =
  via == "pass" implies before.status == LinkOnline

pure def stepTheMonthNeverGoesBack(before: LinkState, after: LinkState): bool =
  after.month >= before.month

pure def stepAMonthsUseNeverShrinks(before: LinkState, after: LinkState): bool =
  after.month == before.month implies (
    after.requests >= before.requests and after.minutes >= before.minutes
  )

pure def sometimesAnApprovedAgentPassesARequest(s: LinkState): bool =
  s.status == LinkOnline and s.requests > 0 and s.agents.contains("agent-1")

pure def sometimesTheMonthRunsOut(s: LinkState): bool =
  s.minutes == minutesPerMonth

pure def sometimesALinkIsRemoved(s: LinkState): bool =
  s.status == LinkRemoved

pure def sometimesANewLinkStartsFull(s: LinkState): bool =
  s.status == LinkOnline and s.requests == requestsPerMonth and s.agents.size() == 0

pure val eval_witness_sometimesAnApprovedAgentPassesARequest = (
  "connect",
  ("approveAgent", "agent-1", true),
  ("pass", "agent-1", VoiceSpeak, 1)
)

pure val eval_witness_sometimesTheMonthRunsOut = (
  "connect",
  ("countMinutes", 1, 10000)
)

pure val eval_witness_sometimesANewLinkStartsFull = (
  ("startFrom", 1, 100000, 0),
  "connect"
)
```
