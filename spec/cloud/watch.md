# Watching the Service

The owner sleeps, travels and has other work. So hosted Bluebox looks at itself every five minutes, writes to its owner when a person is needed, and keeps a copy of its database. What it watches is in its own books: how many jobs worked, how many failed, and how much money was used. It never looks at what somebody said, wrote or heard.

## Story: Know when something is wrong without looking

> As the owner of a hosted Bluebox, I want a mail when calls fail, money runs strange or a company behind it is down, and a copy of the database every day, so that I can sleep and still be the first one who knows.

### A part is called down only when most of its work fails, and a quiet hour changes nothing

The parts are the voice, the ears, the brain and buying. The service counts what worked and what failed in the last fifteen minutes. A part is down when at least three jobs failed and no more than that worked. One bad job wakes nobody. Work that a program dropped by itself is no failure of a part. While nobody uses a part, nobody can say how it is, so a note about it stays until a job works again. A job for which the voice service had no room counts as failed here, because the person got nothing. The jobs of [free calls](./free.md) count like all others.

The note says what the company behind the part answered when it was asked: that it does not answer, that it does not take our key any more, or that it answers and still does not do the work. Then most often its plan is used up.

The same count is kept for the parts of the five-minute tidy-up itself. When one breaks, the others still run.

```quint
type PartState = NobodyKnows | Works | Down

pure val lookSeconds = 900
pure val leastFailed = 3

pure val workedValues = Set(0, 1, 2, 3, 4, 100)
pure val failedValues = Set(0, 1, 2, 3, 4, 100)

pure def partState(worked: int, failed: int): PartState =
  if (failed >= leastFailed and failed >= worked) Down
  else if (worked > 0) Works
  else NobodyKnows

pure def lawFewFailuresWakeNobody(worked: int, failed: int): bool =
  failed < leastFailed implies partState(worked, failed) != Down

pure def lawAPartThatMostlyWorksIsNotDown(worked: int, failed: int): bool =
  (failed >= 0 and failed < worked) implies partState(worked, failed) == Works

pure def lawAQuietPartIsNeitherDownNorWell(failed: int): bool =
  failed < leastFailed implies partState(0, failed) == NobodyKnows
```

### Money that runs strange is told before it is gone

The owner is told when four fifths of the day's limit for all customers together are used, and again when the dearest single job no longer fits, because from then on people are refused. The owner is told, too, when the money for the [free calls](./free.md) of the day is used up, because from then on new people read that they have to wait. The owner is also told when a day uses more than $20 and more than three times the busiest day of the week before.

Once a day the service adds up its own books. What a wallet says was used must be the sum of its charges, and each payment must be in the wallet of the person who paid. When that is not so, it can only be a mistake in the service or a database that was changed by hand.

Nothing is switched off by itself for any of this. The limit of the day already refuses all work that the owner did not allow.

```quint
type DayMoney = Plenty | NearlyUsedUp | UsedUp

pure val dearestJob = 200000
pure val worthAWord = 20000000
pure val muchMore = 3

pure val dayTotalValues = Set(0, 39999999, 40000000, 49800000, 49800001, 50000000)
pure val dayLimitValues = Set(0, 200000, 50000000)
pure val todayValues = Set(0, 19999999, 20000000, 24000000, 24000001)
pure val busiestValues = Set(0, 8000000, 100000000)

pure def dayMoney(dayTotal: int, dayLimit: int): DayMoney =
  if (dayLimit <= 0) Plenty
  else if (dayTotal + dearestJob > dayLimit) UsedUp
  else if (dayTotal * 5 >= dayLimit * 4) NearlyUsedUp
  else Plenty

pure def isMuchMoreThanUsual(today: int, busiest: int): bool =
  today >= worthAWord and today > busiest * muchMore

pure def lawAFullDayIsAlwaysTold(dayTotal: int, dayLimit: int): bool =
  (dayLimit > 0 and dayTotal >= dayLimit) implies dayMoney(dayTotal, dayLimit) == UsedUp

pure def lawASmallDayIsNeverStrange(today: int, busiest: int): bool =
  today < worthAWord implies not(isMuchMoreThanUsual(today, busiest))
```

### The owner gets one mail for all new notes, never more than one in half an hour, and one each morning

Everything on the owner page under "Needs you" also goes out by mail, once. Notes that come while the last mail is younger than half an hour wait and go together. When a note solved itself, the next mail says so. A mail that could not be sent is tried again every five minutes. No mail names a customer, a voice of theirs, a number that was called, or a word that was said.

Each morning one mail tells what the last day was like: what worked, what failed, what was used and paid, how many free calls there were and what they cost, and what still needs the owner. It also comes when nothing happened. So a morning without this mail means that something is wrong.

```quint
pure val restSeconds = 1800
pure val reportHour = 15

pure val sinceLastMailValues = Set(0, 1799, 1800, 86400)
pure val dayValues = Set(0, 1, 2, 3)
pure val hourValues = Set(0, 8, 9, 14, 15, 23)
pure val lastDayValues = Set(0, 1, 2, 3)

pure def mayMail(sinceLastMail: int): bool = sinceLastMail >= restSeconds

pure def isDue(day: int, hour: int, lastDay: int, dueHour: int): bool =
  day > lastDay + 1 or (day > lastDay and hour >= dueHour)

pure def reportIsDue(day: int, hour: int, lastDay: int): bool = isDue(day, hour, lastDay, reportHour)

pure def lawAReportComesOnceADay(day: int, hour: int): bool = not(reportIsDue(day, hour, day))
```

### Every day the whole database is copied to another store, and the last whole copy is never deleted

At night the service writes its database as plain database commands to a store of its own. What lives only for minutes or weeks, or can be made again, is left out: sessions, sign-in codes, counters and the samples of the ready voices. So after a copy is brought back everybody signs in again. A copy counts only when its list, which is written last, is there. Copies are deleted after thirty days, but never the newest one. The owner is told when a copy did not work, by the same rule as for the other parts of the tidy-up.

Bringing a copy back must not bring back what a person deleted. As long as the old database can still be read, accounts that were closed since then stay closed, and voices, keys, passkeys and links that were removed stay removed. An address that left the line stays away, and a number that is never to be called again stays on its list. People who came since then keep their account, their voice and their place in line, and their payments are read again from Stripe. What was used since then is given to the customers. Everything stays stopped until the owner lets work go on.

```quint
pure val backupHour = 9
pure val keptDays = 30

pure val ageValues = Set(0, 29, 30, 31, 400)

pure def backupIsDue(day: int, hour: int, lastDay: int): bool = isDue(day, hour, lastDay, backupHour)

pure def mayDeleteBackup(age: int, hasNewer: bool): bool = hasNewer and age > keptDays

pure def lawTheNewestBackupStays(age: int): bool = not(mayDeleteBackup(age, false))

pure def lawABackupIsKeptForThirtyDays(age: int, hasNewer: bool): bool =
  age <= keptDays implies not(mayDeleteBackup(age, hasNewer))
```

### Anybody can ask whether the service is awake, and learns nothing else

`GET /api/cloud/health` says yes when the database answers and the last look is not older than fifteen minutes. Otherwise it says no, with the status 503. A program outside, at another company, can ask it every few minutes and call the owner. That is needed for the one case in which the service cannot write a mail, because it is gone itself.

```quint
pure val sinceLastLookValues = Set(0, 300, 900, 901)

pure def isAwake(sinceLastLook: int): bool = sinceLastLook <= lookSeconds

pure def lawAServiceThatDoesNotLookIsNotAwake(sinceLastLook: int): bool =
  sinceLastLook > lookSeconds implies not(isAwake(sinceLastLook))
```
