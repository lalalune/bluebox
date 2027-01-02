---
name: influencer-video
description: Make short vertical videos with an AI-generated host - a talking take, jump cuts, full-screen motion graphics, real screenshots, stock and memes - and the blog and social posts that go with them. Use when asked for a UGC or explainer video, a tech-tips video, a product comparison video, a new digital influencer, or more content for an existing one.
---

# Influencer video

The tools are in `gtm/studio/`. AutoGTM (`gtm influencer`, skill
`11-gtm-influencers`) keeps each persona, its channels, every piece and its
approval; this skill makes the piece. Assets, likenesses, takes and scene plans
live in the private assets repository, never here. `FAL_KEY` comes from the
environment and is never written to a file in a repository.

## What makes a piece work

1. **The first line is the whole job.** Write the hook first: absurd, specific,
   spoken in under four seconds, paired with a full-screen picture that is the
   joke ("That's not grandma. Grandma's at bingo." over a grainy 1994 rave
   photo). No "plot twist", no "did you know", no stock-photo look. If the
   picture could be a bank advert, replace it.
2. **One idea, three beats, a payoff.** 100 to 120 spoken words fill 42 to 45
   seconds of take and cut down to 31 to 38. Each beat gets a named villain or
   image (Brenda, Kyle, a timeshare in Florida), never an abstraction.
3. **Edgy and over the top, and still true.** The joke carries a fact a viewer
   can use. Mean about scammers, hold music and bad prompts; never about the
   viewer's body, group or misfortune.
4. **The host's lines are fixed.** The intro follows the hook and the sign-off
   ends the video, word for word, from the persona.
5. **Nothing covers her mouth.** She is full screen, or the graphic is full
   screen and she is the face-tracked circle. Never a panel over her face.
6. **Real things beat generated things** for evidence: the vendor's page, the
   paper, the repository. Generated images are for jokes.

## Honesty rules

- The platform's AI-content label is switched on at every upload. What the
  persona's own site and profiles say about her is the owner's decision,
  recorded in the persona file.
- She never claims to have tested or used a named product. "I read the fine
  print" is true; "I tested nine" is not. Her life story comes from the
  biography in the persona file and nowhere else.
- A fact about a product comes from that vendor's own page, read today.
- A piece that names the product its team makes needs a disclosure. If the
  owner adds it in post, hand the piece over saying it has none yet. While a
  persona is in its audience phase the product is not named at all.
- A blocked page or a robot check is a stop: use another source.

## Steps

1. **Research.** `research.py <assets> shot <name> <url>` screenshots a page;
   `commons` pulls licensed images from Wikimedia; `meme` finds a template;
   `gif` (GIPHY_API_KEY) and `stock` (PEXELS_API_KEY) find reaction clips and
   stock video; `search` lists candidates first. Every file is written to
   `sources.json` with its page, author and licence. Look at each file: crop
   out cookie banners, drop any that show a robot check. Meme templates and
   GIFs belong to their owners: a person decides whether a piece may use one.
2. **Script.** Hook, intro line, beats, payoff, sign-off. Read it aloud against
   the word count. Spell years and numbers as words.
3. **Record.** Put the script in a jobs file and run
   `FAL_KEY=... python3 record.py jobs.json <out>`. `base` describes the host
   and the handheld selfie look; `direction` sets the performance; `images` and
   `loops` make the joke pictures and four-second silent loops. "Exhausted
   balance" means the account needs money: say so and stop.
4. **Transcribe and compare.** `whisper take.wav --model base --language en
   --word_timestamps True --output_format json`. The words must match the
   script; re-record a take that drops or changes a line.
5. **Plan scenes.** One scene per beat in a plan file: `video`, `words`,
   `script`, `assets`, `out`, `scenes`. Every scene after the first starts `at`
   a phrase from the script. Kinds: `emma` (host full screen with a lower
   third), `meme` (picture or loop with top and bottom text), `kinetic` (big
   words and emoji), `list` (numbered cards, optional `note` for a disclosure),
   `chat` (bubbles and a stamp), `call` (incoming call), `wave` (two voices),
   `shot` (real screenshots scrolling in a card with a name and tags).
6. **Edit.** `python3 edit.py plan.json` trims silences into jump cuts, follows
   her face for the circle, times captions to the words and adds the sounds.
   It prints the length, cut count and face detections.
7. **Look before sending.** Sample a frame from every scene and read it: the
   subject of a picture is not behind the captions or the circle (use `zoom`
   and `oy`), no text is cut off, the face is centred. Watch it once for pace.
8. **Hand over.** The final, a share copy (`libx264 -crf 24`), the take and the
   plan go to the assets repository; record the piece with
   `gtm influencer piece.upsert` and leave approval and posting to a person.

## The site and its posts

A persona's blog is a static folder: `index.html`, `about.html`, `posts/`,
`thumbs/`, `videos/`. One header on every page holds her photo, a wordmark and
the social icons. Posts carry no date, byline or source list: a source is a
link on the sentence it supports, and a post's video sits at the end.

- **Search first.** Collect what people type with the free autocomplete
  endpoint and read page one for each query. Small sites win long questions
  ("in simple terms", "for non-programmers", "for me"), not head terms. Each
  post answers one query: keyword-first title under 60 characters, a
  140 to 160 character description, the answer in the first paragraph,
  question headings, links to related posts, and a `faq` section of real
  questions. Say that volumes are judged, not measured, unless a paid tool ran.
- **Thumbnails.** `FAL_KEY=... python3 yt_thumbs.py scenes.json likeness.png
  out` draws the host reacting in front of an over-the-top scene and sets two
  lines of text on it; the same image is the link preview. A fourth argument
  describes a host other than the default one. Look at every one.
- **Metadata.** `python3 seo.py site https://domain "Site name" Author` stamps
  canonical links, Open Graph and card tags, article, FAQ and breadcrumb data,
  and writes the sitemap, robots file, feed and favicon. Run it after any
  change to a title, and again with the new address when the site moves. A
  `dates.json` in the site folder (slug to `YYYY-MM-DD`), or a date at the end
  of a slug, dates a post and sorts the home page newest first.
- **Publish.** `wrangler deploy` from the persona's folder; the domain is two
  `custom_domain` routes in `wrangler.jsonc`. Fetch the home page, a post, the
  sitemap and a thumbnail from the live address before saying it is up.

## A new persona

Generate one likeness and two or three variants in other rooms from it
(`nano-banana-pro/edit` with the first as reference), write the persona file
(voice, intro, sign-off, pillars, biography, never-mention list), build the
site, draft each profile, then `gtm influencer persona.upsert`.
People create the accounts.
