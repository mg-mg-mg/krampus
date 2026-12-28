# Hack-mas 2026 submission draft

> Updated 2026-12-28 19:00 KST after the privacy/honesty repair (C1·C2·M1–M6).
> Evidence: local evidence bundle (not committed) · [live verification](live-verification.md) §5.
> **Quarantine notice:** the 17:14 live ledger was built before the `visibility=public` filter and is
> not usable for submission. Numbers below are marked where they come from that quarantined run and
> must be replaced by the public-only re-run (next step). The Control Room is locked again
> (`auth = sprite`) until that run is done.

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
- ⚠️ First live run (17:00–17:14 KST) is **quarantined** (it included private repositories before the `visibility=public` filter existed). The figures below describe that run only and must be replaced by the public-only re-run: `SELF-GRADE 8/8 PASS`, 54 naughty · 58 nice · 125 excluded · 9 repeat offenders · badge `REPEAT OFFENDER ×4`, adapters `github: ok · oauth-connector · 242 requests · 0 failures` · `pinecone: ok · documents · 168 requests · 0 failures`, Pinecone index `krampus` (managed, aws us-east-1).
- Live forgive → undo (mechanism verified): forgive bumped v1 → v2 and moved the receipt hash; `undo forgive` restored v1 with the **identical** receipt hash. Item id and repo name are withheld.
- Nightly automation `krampus-nightly`: cron `59 23 * * *` Asia/Seoul, exec `after: sleep_if_woken`; next run 23:59 KST.
- Public-only re-run: pending (public repos currently yield 0 naughty candidates — see the Step 2 plan in the handoff report).

**Code** · https://github.com/mg-mg-mg/krampus
**Live** · `https://http--krampus-1--default--mg-444.sprites.app/` — **locked** (`auth = sprite`, anonymous → HTTP 302) since 2026-12-28 18:55 KST; it will be made public again only after the public-only re-run.
**Demo video** · v1 withdrawn from the repo (it showed quarantined repo names); v2 to be recorded after the re-run.

## Share drafts

> **Before posting:** replace the quarantined-run numbers below with the public-only re-run numbers, attach the v2 video, and make sure the Control Room is public again. Nothing here has been posted.

Replace the placeholders before posting. Keep `Live setup pending` out of the post — the live run is done (see [live verification](live-verification.md)). Label any video footage as live Sprite or local fixture.

### X

Santa checks his list twice. Krampus checks every year: Official Coal Receipts for stale public GitHub work — REPEAT OFFENDER receipts from Pinecone, self-grade 8/8 on a Fly.io Sprite. [PUBLIC CONTROL ROOM URL] https://github.com/mg-mg-mg/krampus [DEMO VIDEO URL] @flydotio

(Recount the weighted length before posting: URLs count ~23 each. Both URLs are placeholders until the public-only re-run and video v2 are ready.)

### Bluesky

I left a TODO for next December. Krampus brought receipts. It runs on a Fly.io Sprite, reads my public GitHub through the OAuth connector (private repos filtered twice), stores every year's receipts in Pinecone and finds the repeat offenders. Forgive is one command and undo restores the same hash. Hack-mas with @flydotio. [DEMO VIDEO] [REPO] [LIVE]

### LinkedIn

Which unfinished project keeps coming back every year? For Hack-mas I built Krampus to answer that question from public GitHub activity. It runs nightly at 23:59 KST on a Fly.io Sprite, stores every year's Official Coal Receipts in a Pinecone document index through the Sprites connector, and uses hybrid search to stamp the repeat offenders and discloses that past years are reconstructed from the GitHub timeline. One offender gets a 90-minute plan split across three sessions (or an archive plan when it is two years past the line). @flydotio

[DEMO VIDEO] [REPO]

### Reddit · r/SideProject

**Title** · I built a Christmas terminal that prints coal receipts for stale pull requests

Krampus compares this year's unfinished GitHub work with earlier receipts stored in Pinecone. I wanted to see why a match was rejected as much as why it counted — the docket shows each year's search call and score. The demo walks through the evidence and a reversible pardon. What would you count as the same unfinished task across two years?

Built for Hack-mas with @flydotio. [DEMO VIDEO] [REPO]

## Official submission form (checked 2026-12-28 17:50 KST — not submitted)

- URL · https://docs.google.com/forms/d/e/1FAIpQLSfyfa0GMCBakU0rt54H54aFKYaVroS7R0yL96fNtbItREuRxg/viewform — “Hackmas: submit your agent”, linked from https://fly.io/hackmas/ (“How to submit” / `#hackmas-submit`). Due 11:59 PM Pacific, January 1; winners by January 7.
- Fields · (1) Google account email (prefilled) · (2) Fly.io account email if different · (3) **What is your agent called?** \* · (4) **What does your agent do? A sentence or two is perfect.** \* · (5) **Which Sprites connector (or connectors) did you use?** \* · (6) Is there anything else you'd like the judges to know?
- Answers to prepare: (3) `Krampus` · (4) the One-line pitch above · (5) `GitHub OAuth connector and Pinecone API-key connector (Sprites connectors)` · (6) code link `https://github.com/mg-mg-mg/krampus`, live Control Room URL (public again after the re-run), demo video link, `SELF-GRADE 8/8 PASS` from the public-only live run.

## Submission checklist

Use the [official Hack-mas rules](https://fly.io/hackmas/) for eligibility and submission.

- [x] Built during Hack-mas. First commit `41f447b` at `2026-12-26T17:18:46+09:00`.
- [ ] Demonstrate the agent running on Fly.io Sprites. First live run `run-20261228-1713` was `SELF-GRADE 8/8 PASS` but is quarantined (private repos); public-only re-run pending.
- [x] Prove at least one Sprites connector. Both GitHub OAuth and Pinecone BYOK captured (`connectors.txt`, `run.adapters`, P5 call log). Credentials stay in the gateway.
- [ ] Submit a working code link, demo link and the one- or two-sentence description. (Code link ready; demo video v1 withdrawn — v2 after the re-run; upload URL pending.)
- [ ] Publish one share post with a short demo and tag @flydotio. Save the post link.
- [ ] Confirm one entry per developer and compliance with the Fly.io Terms of Service.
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

- Demo video v1 was withdrawn (quarantined names); v2 and its public URL are pending the public-only re-run. Official form URL confirmed (Google Form above); submission not sent.
- The live Control Room is **locked** (`url_settings.auth = "sprite"`; anonymous `curl` → HTTP 302) since 2026-12-28 18:55 KST. Re-open it only after the public-only re-run and a fresh anonymous check.

- Pinecone billing page not inspected (API key + index work; Starter plan is $0 by price page; no card was entered during this work).
