# Hosted Bluebox

A person copies their own voice and types what it says. The same voice can also talk on the phone: calls go out over the person's own iPhone, and Bluebox listens, thinks and speaks. All of that runs online, in [`apps/cloud`](../apps/cloud). Nothing has to be downloaded to hear, think or speak.

**Where it stands:** it works from sign-up to deleted account on one computer, with pretend versions of the voice, the ears, the brain, Stripe and email. It has never run online. The voice, the live ears and the brain were tried with real keys on one Mac. It is not open, and nothing is for sale.

- [What runs where](#1-what-runs-where)
- [What it costs](#2-what-it-costs)
- [What it promises](#3-what-it-promises)
- [Try it on your own computer](#4-try-it-on-your-own-computer)
- [Put it online](#5-put-it-online)
- [How it is built](#6-how-it-is-built)
- [What is not done](#7-what-is-not-done)

---

## 1. What runs where

| Part | Who does it | Where |
| --- | --- | --- |
| Voice | Cartesia, Sonic 3.6 | Online |
| Ears | In a call Ink 2 at Cartesia, live. For files, and as the spare in a call, Whisper at Cloudflare | Online |
| Brain | gpt-oss-120b, at Cloudflare. The owner can pick Cerebras, which runs the same model | Online |
| Accounts, money, pages | Our own code at Cloudflare. Stripe takes the payments | Online |
| The phone line, dialing, hanging up, the address book, stopping | The Bluebox program | The person's own Mac |

There is one address for everything: `https://blueboxphone.com`. The pages, the accounts and the addresses for programs are all there.

The program on the Mac is free and small. It has no voice, no ears and no brain of its own. It needs a Bluebox key, which the person makes on the website and enters once with `bluebox key add`. Without a key it calls nobody and says where to get one. How to install it is in the [README](../README.md#start).

The code is open (MIT), also the code of the hosted service. Anybody may run the whole service for themselves, with their own accounts at Cartesia, Cloudflare and Stripe. The steps are the same as in [Put it online](#5-put-it-online).

---

## 2. What it costs

**Your first call is free. Then from $9 a month.** The free call lasts at most three minutes and speaks with a ready voice. It needs no card. Each email address and each Mac gets one. When it reached nobody it is still there, for three tries at most. All free calls together cost us at most $10 a day, until the owner changes that. The rules are in [`spec/cloud/free.md`](../spec/cloud/free.md). There is no free plan. Prices are written once, in [`spec/core/plans.md`](../spec/core/plans.md), and `bluebox billing plans` prints them without going online.

| Plan | Price | Voices | If you only type | If you only call |
| --- | ---: | ---: | --- | --- |
| Starter | $9 a month | 1 | about 90 minutes | about 128 minutes |
| Creator | $19 a month | 3 | about 190 minutes | about 271 minutes |
| Studio | $39 a month | 10 | about 390 minutes | about 557 minutes |

Each plan gives its whole price as money to spend. What is not spent stays and never expires. A top-up adds $10 or $25. Only somebody with an open plan that has a voice can buy one.

| Use | Price |
| --- | ---: |
| Speaking | $0.10 for 1,000 letters, which is about a minute |
| Listening | $0.0108 a minute, counted by the second |
| Thinking | $0.002 for 1,000 tokens, which are about 750 words |

**A call minute costs about 7 cents.** In a usual minute Bluebox says six short answers (4 cents), listens all the time (1.1 cents) and thinks (1.4 cents). The pages round that up. A call in which Bluebox talks all the time costs about 13 cents a minute. The phone line is the person's own, so we charge nothing for it.

**Before paying**, a person has the free call, and can copy one voice and hear it say one fixed sentence. Typing, saving a sound, more calls and everything else with a key need a plan with money left.

Two things have a price and are not offered: the $100 top-up, and Link. Link is $5 a month for one web address through which online agents reach the Bluebox on a person's own computer. It can be sold when the owner opens links.

---

## 3. What it promises

These rules are written in [`spec/`](../spec) and proved by `pnpm check`.

**Money**

- **One free call, then pay first.** After the free call, work that the money does not cover is refused before it starts.
- **The free call ends politely.** Our service counts the three minutes, not the Mac. Then Bluebox says goodbye and hangs up. Somebody with bad will can still get more than one: three short calls with a changed program, or a new one with a new address and a fresh folder. That is why each free call and each day has a limit in money.
- **Only what arrived costs something.** The highest price is set aside, the real price is charged when the work is done, and the rest goes back. When a sound breaks off, only the parts that were heard are paid. Who leaves in the middle pays for the parts that were already being made. A draft that a call throws away is free. When an answer of the brain breaks off, the question and the words that were sent are paid. A sound or an answer of which nothing arrived is free.
- **Each payment counts once**, also when Stripe tells us twice, late or in the wrong order.
- **Refunds and disputes take the money back out.** An open dispute stops new work. A full refund or a lost dispute also ends the plan at Stripe at once. A part refund ends it with the month that was paid, so nobody is charged again after getting money back.
- **Limits.** $25 a day for each account, and $10 a day until seven days after its first payment. The person can choose less. Four jobs at the same time, because one call listens, thinks and speaks at once. $200 a day for all customers together, until the owner changes it. Free calls are not in it, they have their own $10 a day. Work that fails costs the customer nothing, and only what it cost us stays in those limits. A program that drops a lot of work waits for 15 minutes, then longer, but never in the middle of a call and never because of our own failures.

**Voices**

- **Ready voices from the first day.** Five public voices of Cartesia speak for everybody who has a plan, in calls and for typed text, and in the free call. Nobody has to copy a voice first.
- **Copies only of your own voice.** A person reads a fresh sentence with three random words out loud and agrees, and then a short text with five more. The ears listen to the first 40 seconds, in one channel, and only the part in which both were really read, and which sounds like the person who said the random words, goes to Cartesia. The comparison allows for accents and small slips. It makes copying somebody else hard. It cannot make it impossible.
- **Nobody else can use it.** Somebody else's voice gets the same answer as one that does not exist.
- **Gone means gone.** A deleted voice stops at once, and we ask Cartesia again until it is deleted there too. Without a plan a voice goes after 7 days, with a plan 30 days after the last paid day.

**Calls and keys**

- **Calls stay in the person's hands.** The hosted service cannot dial. Only the program on the person's own Mac can, when the person or an AI app they connected starts it. Stop ends everything at once. The rules are in [`spec/policy`](../spec/policy/index.md) and [`spec/call`](../spec/call/index.md).
- **A call does not end in silence.** When the money runs out, Bluebox says goodbye and hangs up.
- **A removed key does nothing any more**, also for work that began before it was removed.
- **What is said is not kept.** We store how many letters, seconds and tokens were used. Never the words, never the sound.

**The owner**

- **Everything starts closed:** sign-ups, speaking, listening, links and free calls. Thinking opens and closes with speaking.
- **People can get in line.** While sign-ups are closed a person leaves an address, once. On `/desk` you let the next ten in with one press, or invite one address. Each gets one mail, and a link in it takes the address away.
- **One yes.** Nobody opens an account without ticking that they are 18 or older and agree to the terms and the privacy page. The day and the version are kept.
- **Never call again.** A number that said so to one Bluebox is called by none. You can add one on `/desk` when somebody writes to you. The service keeps only a keyed fingerprint of it.
- **A voice that should not exist.** Put the account on hold on `/desk`, then delete its voices there.
- **One switch stops everything.** The next job after it is refused.
- **A hold stays.** Somebody who deletes an account that is on hold or owes money finds the hold again under the same email.

---

## 4. Try it on your own computer

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @bluebox/cloud run try
```

This starts two pages:

- `http://localhost:5340` is the real service.
- `http://127.0.0.1:5341` is the world outside: letters with sign-in codes, a Stripe page without a card, refunds and disputes, a pretend computer, an online agent, and a program with a key. That program speaks a text, or does one round of a call: it listens, thinks and speaks, with the same code as the program on the Mac.

Sign in as `owner@example.com` first and open the switches on `/desk`. Nothing leaves your computer, and everything is deleted when you press Ctrl-C. The voice is a short tone, the ears believe every sentence, and the brain always gives the same answer.

It uses the ports 5340 to 5347. `TRY_PORT=5440` in front of the command moves all eight, so that two can run side by side.

**From your phone.** A phone gives a page the microphone only at an `https://` address. Let something forward two such addresses to the ports 5340 and 5341, for example Tailscale Serve, and name them:

```sh
TRY_SERVICE=https://my-mac.example.ts.net:8443 TRY_OUTSIDE=https://my-mac.example.ts.net:8444 \
  pnpm --filter @bluebox/cloud run try
```

Do this only inside your own network. Everybody who can open the second address can read the sign-in codes.

**With a real voice or brain.** Set `CLOUD_VOICE_KIND`, `CLOUD_VOICE_API` and `CLOUD_VOICE_KEY`, or the ones for the brain, in your terminal before you start it. They are explained in [`.env.example`](../.env.example). Then your voice and your words go to that company, and it costs money there. The ears stay pretend.

**All of it by itself.** `pnpm --filter @bluebox/cloud run walk` goes the whole way in a browser: sign up, copy a voice, pay, type, make a key, one round of a call, a refund, connect a computer, let an agent in, a dispute, delete the account, come back. It needs a test browser. Get it once with `pnpm --filter @bluebox/cloud exec playwright install chromium`. With `--pictures /full/path/to/a/folder` at the end it saves a picture of every screen, in two sizes, light and dark.

**Only the pages.** `pnpm --filter @bluebox/console exec vite --mode stand-in` shows them with invented data. The sign-in code is `ABCD-2345`.

**Only the service**, with your own settings in `apps/cloud/.dev.vars`:

```sh
pnpm --filter @bluebox/cloud run migrate:local
pnpm --filter @bluebox/cloud run dev:cloud
```

---

## 5. Put it online

Steps that only the owner can do start with **You**. Nothing opens by itself, and no step makes a phone ring.

One program does the rest, [`scripts/cloud.mjs`](../scripts/cloud.mjs). Without a word behind it, it lists what it can do. It works only from the Cloudflare sign-in of the owner, and asks before it changes something. Only `stop` does not ask.

### Before the first time

1. **You:** if you pick Cerebras for the brain, ask there first: it says that its pay-as-you-go plan is not for production.
2. **You:** let a lawyer read `/terms` and `/privacy`. Both are drafts.
3. **You:** at Cartesia, take a paid plan (the free one copies no voices). Switch off training on your data before the first voice goes in. Switch on extra use, or Bluebox goes silent when the plan is used up. Then make a key.
4. **You:** at Cloudflare, take the Workers Paid plan, $5 a month, and set a spending alert. Then:
   - Storage, R2: switch it on. It asks for a card and costs nothing up to 10 GB. The daily copy of the database goes there.
   - Email Service, Email Sending, Onboard Domain, `blueboxphone.com`. This adds DNS records under `cf-bounce` and, if there is none yet, a DMARC record that tells others to refuse mail that only pretends to come from you. Add your own address as a verified destination.
   - `blueboxphone.com`, SSL/TLS, Edge Certificates: switch on "Always Use HTTPS". Today the address also answers without a lock.

The older website stays where it is (Cloudflare Pages, project `bluebox-voice`). Do not take the address off it.

**Try the real keys first.** Nothing goes online for it. It costs about 20 cents, asks for the keys in hidden prompts and never saves them:

```sh
node scripts/first-real-test.mjs
```

[This script](../scripts/first-real-test.mjs) tests the voice, the brain, the ears and one whole call without a phone. Then it writes one page with the times and the money that says Go or Not yet. After a Go it can lead you through the first real call, to a second phone of your own. `--plan` shows all of it and sends nothing.

### Publish

5. Look at the plan. This sends nothing:

   ```sh
   node scripts/cloud.mjs plan --owner you@example.com
   ```

   It builds, checks the pages for private data and missing files, and lists what it would make and what that costs. It remembers the address, so later you leave `--owner` out.

   The brain is at Cloudflare and needs no key. For Cerebras add `--brain cerebras`, at every publish, because each one sets it again. Neither ever steps in for the other.
6. **You:** run `npx wrangler login`, then `node scripts/cloud.mjs publish`, and type "publish". Your sign-in address also becomes the owner of the service. Commit first: it refuses changes that are not committed.

   It makes the database and the store, brings the database up to date, puts the service online and walks the way of a stranger. The older website is replaced in one moment, see [below](#how-the-older-website-is-replaced).
7. **You:** wait for the first mail, "Bluebox today". It comes within five minutes. If it does not, the email part of step 4 is not right, and nobody can sign in. Then sign in on `/desk` and add a passkey on `/account`. One address gets at most 15 codes a day, so a stranger who asks for codes in your name could keep you out for a day. A passkey still works then.
8. **You:** in Cloudflare, add one rate limiting rule (Security, Security rules): when the hostname is `blueboxphone.com` and one address sends more than 100 requests in 10 seconds, block it for 10 seconds.
9. **You:** put in the key from Cartesia, from the folder `apps/cloud`. The command asks for it and does not show it:

   ```sh
   npx wrangler secret put CLOUD_VOICE_KEY --name bluebox-cloud
   ```

   Only if you picked Cerebras, do the same with `CLOUD_BRAIN_KEY` and the key from there.

   Then make the secret for the list of numbers that nobody calls again. This makes it and puts it in without showing it. Do it once and never again, because with a new secret the old list is empty:

   ```sh
   openssl rand -hex 32 | npx wrangler secret put CLOUD_NEVER_KEY --name bluebox-cloud
   ```
10. **You:** in the Cloudflare dashboard, add the variable `CLOUD_SUPPORT_EMAIL` with the address customers can write to.
11. See what is still missing, each by its name. It never shows a value:

    ```sh
    node scripts/cloud.mjs check
    ```

The script sets the other addresses. All names are in [`.env.example`](../.env.example). To run the service at your own address, change the names in `TARGET` at the top of [`scripts/deploy-cloud.mjs`](../scripts/deploy-cloud.mjs).

Finding a number needs a second database, `bluebox-places`, with a list of American places. While it is not there, or empty, finding is closed and says so. Everything else works. When it is loaded, publish again and set the variable `CLOUD_FIND_KIND` to `overture`.

### How the older website is replaced

A Worker route is a rule in front of an address. Publishing sets one, `blueboxphone.com/*`, only after the new pages are uploaded. From then on the new service answers, and the older website still stands behind it. So there is no minute without a page and no wait for DNS or a certificate. `node scripts/cloud.mjs old-site` takes the rule away again. That is how Cloudflare describes its routes. At this address it has not been tried yet, so look at the page while you publish. If the rule does not work, people simply go on seeing the older website.

`www.blueboxphone.com` leads to `blueboxphone.com` from then on. The older website had no address that the new one does not have. Addresses that move get a line in the file `_redirects` beside the pages, and every publish checks that each of them leads to a page in one step.

### Sell

12. **You:** start with Stripe's test key. Run this and paste it. The key stays hidden:

    ```sh
    node scripts/setup-stripe.mjs --webhook https://blueboxphone.com --put
    ```

    [This script](../scripts/setup-stripe.mjs) makes what is missing in Stripe, hands the two secrets to Cloudflare and prints the price ids. Run it again and it changes nothing. Stripe shows the secret of a webhook only once: if you lost it, delete the webhook in Stripe and run the script again.
13. **You:** add the price ids as variables of the Worker: `STRIPE_PRICE_STARTER_MONTHLY`, `STRIPE_PRICE_CREATOR_MONTHLY`, `STRIPE_PRICE_STUDIO_MONTHLY`, `STRIPE_PRICE_TOPUP_10` and `STRIPE_PRICE_TOPUP_25`. Leave one out and that thing is not sold. Leave out `STRIPE_PRICE_LINK_MONTHLY` while links stay closed. The prices in Stripe must be the same as in [`spec/core/plans.md`](../spec/core/plans.md), or nobody can buy. To change an id later, write the new one first and keep the old one after a comma.
14. **You:** open speaking and listening on `/desk`. While a test key is in, only you can buy, and sign-ups cannot open. Buy with a test card, copy your voice, type, and call somebody who agreed to it. Measure how long the first sound takes. Delete the voice, and look at Cartesia if it is gone there too.
15. **You:** change to real payments. Delete all test voices. Delete the test database with `npx wrangler d1 delete bluebox-cloud`. That cannot be undone, so do it only while no real customer exists. Do the steps 6, 7 and 12 again, with `--live` and the live key in step 12, and put in the new price ids.
16. **You:** buy Starter with your own card, use it, and give the money back in Stripe. The service then ends the plan there by itself. Look if it did.
17. **You:** on `/desk`, choose a low daily limit for the first week. Then open speaking, listening and free calls, and let the first people in with "Invite" or from the line. While "Free calls" is closed, the pages show only the price. Open sign-ups for everybody last.
18. Change the texts that say the service is not open: "Start" and "Hosting" in the [README](../README.md), and [`SKILL.md`](../skills/bluebox/SKILL.md).

A later publish keeps the secrets, the price ids and the support address. It says what is open before and after, and stops with a loud word when something opened by itself.

### What it costs to run

| | Price when we looked, December 2026 |
| --- | --- |
| Cloudflare, Workers Paid, with the database, the pages and 3,000 emails a month | $5 a month |
| Cartesia, Startup plan | $49 a month for 1.25 million letters, then about $45 for each million |
| Ink 2 at Cartesia, live in a call | 180 letters of the plan above for each minute, about $0.0081 when they are used up |
| Whisper at Cloudflare, for files and as the spare | about $0.001 a minute, because it is asked twice |
| gpt-oss-120b, at Cloudflare or Cerebras | $0.35 for a million tokens in, $0.75 for a million out |

While nobody uses it, only the first two cost anything.

Cartesia limits how many calls can be heard live at the same moment: 20 with the Startup plan and 60 with Scale. A call that finds no place after three seconds is heard one sentence at a time by Whisper.

### When something is wrong

| What happened | What to do | How long it takes |
| --- | --- | --- |
| Anything, and you want it to stop | "Stop everything" on `/desk`, also from a phone. Or `node scripts/cloud.mjs stop` | Seconds |
| The new version is bad | `node scripts/cloud.mjs back` | Under a minute |
| The first version ever is bad | `node scripts/cloud.mjs old-site` | Under a minute |
| Data was damaged | `node scripts/cloud.mjs restore --at 2026-12-31T08:00:00Z`, a moment before the damage, up to 30 days ago | A few minutes |
| The database is gone | `node scripts/cloud.mjs backups`, then `restore --from` with one of the names, then `publish` | About ten minutes |

**Stop.** It refuses all paid work, hangs up all links and lets nobody new in. A sentence that is being spoken still ends, a running call says goodbye. Money, cards and plans stay as they are, and Stripe goes on charging the monthly plans. `go-on` opens again what was open.

**Back.** Only the code goes back, to what was online before the last publish, with the keys it had then. The database stays, so no payment is lost. That works because every change to the database only adds something. A test refuses any other change.

**Restore.** This is for damaged data only, because it takes the money back to that moment, too:

- What people deleted since then stays deleted: accounts, voices, keys, passkeys, links. New people keep their account and their voice.
- Payments of the last seven days are read again from Stripe by themselves. What was used since then is given to the customers. The program says how much that is before it asks you.
- Everybody signs in again. Everything stays stopped until you say `go-on`.
- After `--from` a copy nothing is left that says what was deleted after that copy. Tell your customers.

Cloudflare can take the database back to any minute of the last 30 days. The daily copies in the store `bluebox-backup` are for the case that the database itself is deleted. They are kept for 30 days, too, and hold no session and no code.

An account on hold can still be charged by Stripe each month, so cancel its plan in Stripe if you do not want it back.

### A night without you

Every five minutes the service looks at itself. What needs a person stands on `/desk` under "Needs you" and is sent to you by mail, at once, and then at most every half hour. When something solved itself, the next mail says so. Every morning at 7 in California (8 in summer) one mail tells about the last 24 hours. **If that mail does not come, something is wrong.** No mail names a customer or a word that was said.

| What goes wrong at night | What happens by itself | What you hear |
| --- | --- | --- |
| Cartesia, the ears or the brain is down | Each job fails and costs nothing. Nothing else steps in, except that a call goes on with one sentence at a time when only the live ears are away. It works again when they do | "The voice is down", with what the company answered: no answer, our key refused, or the plan is used up |
| One company is slow for a minute | Nothing. One or two bad jobs wake nobody | Nothing |
| Somebody uses far too much | An account stops at $25 a day, or $10 in its first week. All together stop at the limit you set on `/desk` | At four fifths of the limit, when it is used up, and when a day is three times the busiest one of the week |
| Stripe is down | Nobody can buy. Payments that arrive late are compared once a day and put right | "Buying is down" |
| Money does not fit | Nothing is stopped by itself | "The books do not add up". Press "Stop everything" and look before anybody pays again |
| A dispute | That account cannot start new work | One mail. Answer in Stripe |
| Mails cannot be sent | Tried again every five minutes. A passkey still works | Nothing by mail. No morning mail |
| The whole service or its timer is down | Nothing can happen | Nothing by mail. No morning mail |

For the last two somebody outside has to look. `https://blueboxphone.com/api/cloud/health` answers 200 while all is well and 503 when the timer stands still. **You:** let a free watching service ask that address every five minutes and call your phone.

---

## 6. How it is built

One Cloudflare Worker, `bluebox-cloud`, serves the pages and does the work.

| Part | Where | What it keeps |
| --- | --- | --- |
| Accounts, keys, voices, money | D1, [`apps/cloud/migrations`](../apps/cloud/migrations) | Hashes of keys and sessions, the id of each voice at Cartesia, the sentence that was read, payments and charges |
| Links | Durable Object `Box`, one for each link | The connection, approved agents, this month's counters. No text, no sound |
| Voice | Cartesia, through [`voice-service.ts`](../apps/cloud/src/speech/voice-service.ts) | The copied voices, until we delete them there. The ready voices are its own |
| Brain | Cloudflare or Cerebras, through [`apps/cloud/src/brain`](../apps/cloud/src/brain) | We store nothing of it |
| Ears | Cartesia or Cloudflare, through [`apps/cloud/src/speech`](../apps/cloud/src/speech) | We store nothing of it |
| Finding a number | A list of American places from the Overture Maps Foundation in a D1 database of its own, through [`apps/cloud/src/find`](../apps/cloud/src/find) | How many look-ups each account had today. Never what was looked for |
| Cards, invoices, tax, cancelling | Stripe | We never see card numbers |
| Watching and mails to the owner | [`apps/cloud/src/watch`](../apps/cloud/src/watch), every five minutes | Counts of what worked and failed |
| A copy of the database each day | R2, store `bluebox-backup` | The database without sessions, codes and counters, for 30 days |

The voice file can also talk to a voice server that somebody runs on their own ([`services/voice`](../services/voice)). That server is set aside and not part of the launch.

A message from Stripe is only a doorbell. The service checks its signature, reads the payment back from Stripe and stores that answer. The money to spend comes from our own price list, never from the message.

The program on the Mac, the pages and the service share one contract, [`packages/core/src/cloud.vibe`](../packages/core/src/cloud.vibe): prices, limits, every request with its answer, and the words for every refusal.

| Address | Who may use it |
| --- | --- |
| `/v1/voices`, `/v1/audio/speech`, `/tts/bytes`, `/v1/audio/transcriptions`, `/v1/chat/completions`, `/v1/left` (only reads the money and the plan) | Anybody with a key |
| `/api/cloud/voices` and what is below it | A signed-in person, from our own pages, and that person's own Mac, connected with a short code. Never a key that somebody copied |
| `/api/cloud/offer`, `/health`, `/codes`, `/sessions`, `/passkeys/challenge`, `/passkeys/sign-in` | Anyone |
| `/api/cloud/desk` | The owner |
| The rest of `/api/cloud` | A signed-in person, from our own pages only |
| `/api/cloud/links/claim`, `/link/<link>` | A person's own Bluebox |
| `/mcp/<link>` and `/oauth/<link>` | An agent the person approved |
| `/stripe/webhook` | Stripe, checked by signature |

### The addresses for a key

They have the same shape as those of OpenAI and Cartesia. The program on the Mac uses them for calls.

```sh
curl https://blueboxphone.com/v1/audio/speech -H "Authorization: Bearer YOUR_KEY" \
  -d '{"input": "Hello"}' -o hello.wav
curl https://blueboxphone.com/v1/audio/transcriptions -H "Authorization: Bearer YOUR_KEY" -F file=@hello.wav
curl https://blueboxphone.com/v1/chat/completions -H "Authorization: Bearer YOUR_KEY" \
  -d '{"model": "bluebox-brain", "messages": [{"role": "user", "content": "Hello"}]}'
```

- **Speaking:** with your own copied voices and the ready ones, all listed at `GET /v1/voices`. Without `voice` it takes your newest own one, or else the first ready one. Up to 2,000 letters at once, as WAV or raw sound with 24,000 samples a second.
- **Listening:** 16-bit WAV files up to 10 MB, one or two channels. Live, over a WebSocket at `/v1/audio/live?sample_rate=16000`: send 16-bit sound as it is spoken, and act only on `said`.
- **Thinking:** text only, up to 16,000 tokens in and 800 out. The only model name is `bluebox-brain`.

### The pages

[`apps/console`](../apps/console) is built once and served in two places: online, and by `bluebox serve` on a person's own computer. A page finds out by itself where it is ([`spec/console/index.md`](../spec/console/index.md)). On a person's own computer nothing is sold.

| Page | For |
| --- | --- |
| `/voice` | Copying your voice |
| `/create` | Typing, hearing, saving |
| `/calls` | What calls from your own phone are and cost, and the key for them |
| `/call`, `/set-up` | Making a call. Only on the person's own Mac |
| `/plans`, `/billing` | Prices, buying, cancelling, the daily limit |
| `/account`, `/keys` | Money left, charges, keys, links, passkeys, deleting the account |
| `/developers`, `/run` | For people who write programs or run Bluebox themselves |
| `/desk` | The owner's switches, limits, accounts on hold and things that need a person |
| `/terms`, `/privacy` | Drafts |

`pnpm console:check` looks at the built pages for missing files and private data. The pages can also stand alone on any host for plain files that answers every address with `index.html`. At `blueboxphone.com` they then show the prices and sell nothing. `VITE_BLUEBOX_HOSTED_URL`, set when you build, gives them one link to the hosted service.

---

## 7. What is not done

- **Only parts have been tried for real,** on one Mac and not online: the voice and the live ears at Cartesia, and the brain. No Stripe and no email yet. How fast a real call answers is not measured.
- **No written yes yet** from Cerebras. It says that its pay-as-you-go plan is not for production.
- **The terms and the privacy page are drafts.** The legal name, the support address and the refund rule are missing, and the privacy page has to name every company that a voice or a text goes to.
- **Listening while somebody talks** and waiting on hold were tried on pretend phone lines only.
- **There is no robot check at sign-up**, only limits: for each visitor, for each mailbox, 200 letters a day to new people and 1,000 a day in all. Add one, such as Cloudflare Turnstile, before you open sign-ups widely.
- **A person on hold can come back** with another email address. A rule in Stripe Radar can catch the same card.
- **The passkey check is our own code.** Somebody else should review it.
- **Nobody can move from one plan to another directly.** They cancel and wait until the paid month ends.
