# Hack-mas 2026 submission draft

> Updated 2026-12-28 20:10 KST — every number below is from the **public-only live re-run**
> (2026-12-28 19:54–20:01 KST). Evidence: [live verification](live-verification.md) §5b.
> The 17:14 quarantined run is superseded; its leaking media were removed from the repo and from
> all git history (19:52 KST `git filter-repo`). The Control Room is **public** again
> (anonymous HTTP 200, 20:02 KST).
> **Submitted 2026-12-28 20:27 KST** — Google Form → "Your response has been recorded." X post published 20:26 KST:
> https://x.com/MG23701145/status/2137510548548059446 · YouTube (unlisted): https://youtu.be/5qqzk4mRhCs
> Screenshots: `docs/screenshots/live/submission-confirmed.png`, `x-post-published.png`, `youtube-unlisted-content.png`.

## Form fields

**Project name**
Krampus

**One-line pitch**
Krampus turns stale GitHub work into Official Coal Receipts, finds repeat offenders across years in Pinecone, and gives you a 90-minute plan to finish one.

**Short description**
Krampus is a personal agent that runs on a Fly.io Sprite. Every night at 23:59 KST it audits your **public** GitHub activity through the GitHub OAuth connector (visibility=public; private repos are dropped twice), issues an Official Coal Receipt for each unfinished promise, and stores the receipts by year in a Pinecone document index through the Pinecone connector. Hybrid search (BM25 + embeddings, fused with RRF) turns past-year receipts into a `REPEAT OFFENDER ×N` verdict, and one repeat offender gets a 3 × 30-minute plan. Past years are reconstructed from today's snapshot as of 31 December of each year, and the page says so.

**Longer description**

I can explain why a pull request sat open for a week. It's harder to explain why I keep abandoning the same fix every December. A list of open tabs loses that history.

Krampus wakes on a Fly.io Sprite at 23:59 KST, checkpoints the ledger and reads public activity through the GitHub OAuth connector. Its Control Room puts a rule, a measurement and an evidence link beside each verdict — including what got excluded and why.

The Pinecone BYOK connector stores receipts by year (y2023–y2026) and answers one hybrid search per naughty item per past year. The Repeat Offender Docket links each accepted year to its search call ID and explains every rejected match. Forgiving an item snapshots the ledger first, marks the receipt forgiven (and re-upserts the Pinecone document as `status: "forgiven"`), and `undo forgive` restores the original receipt hash from the checkpoint.

Krampus picks one open repeat offender for three 30-minute sessions and drafts an issue for me to review (it never opens issues). Eight self-checks grade the evidence and the receipt from measured values only.

**Live run on 2026-12-28 (KST)** — Fly.io Sprite `krampus-1` (org `mg-444`, Free plan), GitHub OAuth + Pinecone BYOK connectors:
- **Public-only re-run (19:54–20:01 KST):** `SELF-GRADE 8/8 PASS` · 2 naughty → 1 after forgive · 52 nice · 14 excluded (15 after forgive) · 1 repeat offender · badge **`REPEAT OFFENDER ×3`** on `mg-mg-mg/alchemy-university` (FLAGGED IN 3 YEARS, 2024–2026; archive plan, 3 × 30 min) · adapters `github: ok · oauth-connector · 134 requests · 0 failures` · `pinecone: ok · documents · 10 requests · 0 failures` · SV1 54/54 anonymous evidence links · private repositories **0** · Pinecone index `krampus` (managed, aws us-east-1) · $0.00.
- `krampus forgive n:mg-mg-mg/krampus-demo-sandbox:commit:b39c2b7` (20:01 KST): ledger v1→v2, receipt hash `c7fbb209020f…` → `8813b1c13357…`, checkpoint `cp-20261228-110105`, call `pc-011` (y2026 `forgiven` upsert, `forgiven_count 1`); page shows `FORGIVEN 1` and `SELF-GRADE 8/8 PASS` after the forgive.
- Nightly automation `krampus-nightly`: cron `59 23 * * *` Asia/Seoul, exec `after: sleep_if_woken`; next run 23:59 KST.
- History rewrite (19:52 KST): `git filter-repo` removed the quarantined screenshots/video from all 8 commits and replaced the private repository names and product name with neutral placeholders; force-pushed `c269811` → `21ebb01`, author kept.

**Code** · https://github.com/mg-mg-mg/krampus
**Live** · https://http--krampus-1--default--mg-444.sprites.app/ — **public** (anonymous `curl` → HTTP 200, 113,517 B, 2026-12-29 11:05 KST, page rewritten by the 23:59 KST automatic run `run-20261228-2359`; ledger v2 unchanged — `SELF-GRADE 8/8 PASS · REPEAT OFFENDER ×3 · FORGIVEN 1`)
**Demo video** · `docs/demo/krampus-demo.mp4` in the repo (90.4 s · 1280×720 · H.264 · 5.0 MB, recorded from the public-only live page) — YouTube unlisted https://youtu.be/5qqzk4mRhCs (channel 222countries) · also attached to the X post

## Share drafts

> **Posted (X only) 2026-12-28 20:26 KST:** https://x.com/MG23701145/status/2137510548548059446 — v2 video attached (1:30), YouTube link inserted, @flydotio tagged. The opening sentence "Santa checks his list twice. " was trimmed because X counted the draft at 295/280 (14 over); posted text ends at 14 chars remaining. Bluesky / LinkedIn / Reddit drafts were not posted.

Keep `Live setup pending` out of the post — the live run is done (see [live verification](live-verification.md)). Label any video footage as live Sprite or local fixture.

### X

Santa checks his list twice. Krampus checks every year: Official Coal Receipts for stale public GitHub work — 1 naughty, 52 nice, REPEAT OFFENDER ×3, FORGIVEN 1, self-grade 8/8 on a Fly.io Sprite. https://http--krampus-1--default--mg-444.sprites.app/ https://github.com/mg-mg-mg/krampus [DEMO VIDEO URL] @flydotio

(Recount the weighted length before posting: URLs count ~23 each. `[DEMO VIDEO URL]` is the only remaining placeholder.)

### Bluesky

I left a TODO for next December. Krampus brought receipts. It runs on a Fly.io Sprite, reads my public GitHub through the OAuth connector (private repos filtered twice), stores every year's receipts in Pinecone and finds the repeat offenders. Forgive is one command and undo restores the same hash. Hack-mas with @flydotio. [DEMO VIDEO] [REPO] [LIVE]

### LinkedIn

Which unfinished project keeps coming back every year? For Hack-mas I built Krampus to answer that question from public GitHub activity. It runs nightly at 23:59 KST on a Fly.io Sprite, stores every year's Official Coal Receipts in a Pinecone document index through the Sprites connector, and uses hybrid search to stamp the repeat offenders and discloses that past years are reconstructed from the GitHub timeline. One offender gets a 90-minute plan split across three sessions (or an archive plan when it is two years past the line). @flydotio

[DEMO VIDEO] [REPO]

### Reddit · r/SideProject

**Title** · I built a Christmas terminal that prints coal receipts for stale pull requests

Krampus compares this year's unfinished GitHub work with earlier receipts stored in Pinecone. I wanted to see why a match was rejected as much as why it counted — the docket shows each year's search call and score. The demo walks through the evidence and a reversible pardon. What would you count as the same unfinished task across two years?

Built for Hack-mas with @flydotio. [DEMO VIDEO] [REPO]

## Official submission form — SUBMITTED 2026-12-28 20:27 KST ("Your response has been recorded.")

- URL · https://docs.google.com/forms/d/e/1FAIpQLSfyfa0GMCBakU0rt54H54aFKYaVroS7R0yL96fNtbItREuRxg/viewform — “Hackmas: submit your agent”, linked from https://fly.io/hackmas/ (“How to submit” / `#hackmas-submit`). Due 11:59 PM Pacific, January 1; winners by January 7.
- The live form (20:20 KST) differs from the 17:50 read: every item is now a manual text field and there are 10 questions, including a separate required **Link to your post on X, Bluesky, LinkedIn, or Reddit (the one where you tagged @flydotio)**.
- Fields and submitted answers (Google account `coalsrbs7@gmail.com`):
  1. Your name \* → `Mingyun Chae`
  2. Email address \* → `coalsrbs7@gmail.com`
  3. The email on your Fly.io account, if it's different → (blank; Fly.io team page shows the same `coalsrbs7@gmail.com`)
  4. What is your agent called? \* → `Krampus`
  5. What does your agent do? A sentence or two is perfect. \* → the One-line pitch above
  6. Which Sprites connector (or connectors) did you use? \* → `GitHub OAuth connector and Pinecone API-key connector (Sprites connectors)`
  7. Link to your code (public github repo) \* → `https://github.com/mg-mg-mg/krampus`
  8. Link to your demo (tell your agent to make the url public) \* → `https://http--krampus-1--default--mg-444.sprites.app/`
  9. Link to your post on X, Bluesky, LinkedIn, or Reddit (the one where you tagged @flydotio) \* → `https://x.com/MG23701145/status/2137510548548059446`
  10. Is there anything else you'd like the judges to know? → YouTube unlisted https://youtu.be/5qqzk4mRhCs · Code · Live · `Live run 2026-12-28 19:54–20:01 KST on Fly.io Sprite krampus-1 (org mg-444): SELF-GRADE 8/8 PASS · REPEAT OFFENDER ×3 · FORGIVEN 1.` · Pinecone connector: documents index "krampus" (aws us-east-1), hybrid search for the Repeat Offender Docket, $0.00. · Team: mg_nomad / Independent.
- Confirmation: `docs/screenshots/live/submission-confirmed.png` · filled-form screenshots `hackmas-form-filled-top.png`, `hackmas-form-filled-bottom-required-x-empty.png`

## Submission checklist

Use the [official Hack-mas rules](https://fly.io/hackmas/) for eligibility and submission.

- [x] Built during Hack-mas. First commit `41f447b` at `2026-12-26T17:18:46+09:00`.
- [x] Demonstrate the agent running on Fly.io Sprites. Public-only re-run `run-20261228-1954` + forgive `run-20261228-2001`: `SELF-GRADE 8/8 PASS`, private repos 0, anonymous HTTP 200 (the 17:14 run is superseded).
- [x] Prove at least one Sprites connector. Both GitHub OAuth and Pinecone BYOK captured (`run.adapters`, P5 call log pc-001–pc-011). Credentials stay in the gateway.
- [x] Submit a working code link, demo link and the one- or two-sentence description. (Google Form submitted 2026-12-28 20:27 KST.)
- [x] Publish one share post with a short demo and tag @flydotio. Save the post link. https://x.com/MG23701145/status/2137510548548059446
- [x] Confirm one entry per developer and compliance with the Fly.io Terms of Service. (Single response, 20:27 KST.)
- [x] Use team **mg_nomad / Independent**. Omit company affiliations and personal contact info from public copy.
- [x] Private repositories never appear in the ledger, page or evidence (`visibility=public` + `private === false`; SV1 anonymous link check).

## Prize targeting

- **Pinecone partner prize · Apple AirPods Pro 3** requires building with the Pinecone connector. Show the adapter strip (`pinecone: ok · documents · … requests`), P5 documents upsert and search calls, and the Pinecone search call IDs behind P4's `FLAGGED IN N YEARS` / `REPEAT OFFENDER ×N` (take the ids from the public-only re-run).
- **Ugliest Sweater Award** covers interface, design or concept. Lead with the stamped receipt and the Krampus Control Room.
- **Grand Prize / Second Place** are general awards. Show the full path from a nightly audit to a reversible decision and a concrete plan.

## Deadlines

| Milestone | When |
|---|---|
| Internal goal | 2027-01-01 12:00 KST |
| Internal safe cut | 2027-01-01 17:00 KST |
| Submissions close | Before midnight PST at the end of Friday 2027-01-01, equivalent to 2027-01-02 16:59 KST |
| Winners announced by email | January 4–7, 2027 |

## Still unverified

- Demo video v2: YouTube unlisted https://youtu.be/5qqzk4mRhCs (anonymous oEmbed HTTP 200 — private videos return 401; anonymous embed page HTTP 200; anonymous watch page hits YouTube's datacenter-IP bot check, not a privacy error). X post live 20:26 KST.
- The live Control Room is **public** (`url_settings.auth = "public"`, 20:02 KST 2026-12-28; anonymous `curl` → HTTP 200; 2026-12-29 11:05 KST → HTTP 200, 113,517 B after the 23:59 automatic run).
- **Resubmission check (2026-12-29 11:04 KST)**: the live Google Form confirmation shows only "Submit another response" (no "Edit your response" — response editing is off), and the Hack-mas rules do not state edit/resubmit (only "multiple projects → separate submission for each one"). The submitted response was not touched; pre-deadline fixes go into the linked repo and live URL in place. Question 10's numbers (`8/8 PASS · REPEAT OFFENDER ×3 · FORGIVEN 1`) still match the live page after the 23:59 run.
- No emailed confirmation from the Google Form was checked; the recorded-response screen (`submission-confirmed.png`) is the evidence.
- Pinecone billing page not inspected (API key + index work; Starter plan is $0 by price page; no card was entered during this work).
