# Never Call Again

A number on this list is called by nobody's Bluebox. It gets there when somebody says so in a call, or when somebody writes to the owner of the service. Each Bluebox at home also has [a list of its own](../policy/index.md), which works without the service.

## Story: Be left alone by every Bluebox

> As somebody who was called by a Bluebox, I want to say once that I do not want to be called again, and be called by nobody's Bluebox after that, so that I do not have to say it to each person who has one.

### A number that said never is called by nobody, and the service keeps no number

When the other side says in a call that it does not want to be called again, the Bluebox at home writes that down for itself and tells the service. The owner can add a number when somebody writes in, and can take one off when it was heard wrong. No customer and no agent can take one off.

The service never keeps the number itself. It keeps a keyed fingerprint of it, made with a secret that is not in the database and in none of its copies. So who finds the database cannot read or guess the numbers. Beside it stands only the day, and if the owner added it. Nobody can see who was called by whom.

Before each call the program at home asks the service about this one number. It sends its key with it. The service answers yes or no and writes the question down nowhere. An account can ask 500 times a day and can add 20 numbers a day. It needs no plan and no money for that, and it works while the account is on hold and while everything is stopped, because it protects others.

```quint
type HowAdded = SaidInACall | WroteToTheOwner

pure val asksADay = 500
pure val addsADay = 20

pure val countedValues = Set(0, 19, 20, 499, 500)

pure def mayAsk(counted: int): bool = counted < asksADay
pure def mayAdd(how: HowAdded, counted: int): bool = how == WroteToTheOwner or counted < addsADay

pure def lawTheOwnerCanAlwaysAddANumber(counted: int): bool = mayAdd(WroteToTheOwner, counted)

pure def lawOneAccountFillsTheListSlowly(counted: int): bool =
  counted >= addsADay implies not(mayAdd(SaidInACall, counted))
```
