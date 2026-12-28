# Hack-mas 2026 submission draft

> Updated 2026-12-28 17:20 KST after the live Sprite run (`krampus-1`, `SELF-GRADE 8/8 PASS`).
> Evidence: `work/workspace/state/evidence/fly-20261228/` · [live verification](live-verification.md) §5.

## Form fields

**Project name**
Krampus

**One-line pitch**
Krampus turns stale GitHub work into Official Coal Receipts, finds repeat offenders across years in Pinecone, and gives you a 90-minute plan to finish one.

**Short description**
Krampus is a personal agent that runs on a Fly.io Sprite. Every night at 23:59 KST it audits your public GitHub activity through the GitHub OAuth connector, issues an Official Coal Receipt for each unfinished promise, and stores the receipts by year in a Pinecone document index through the Pinecone connector. Hybrid search (BM25 + embeddings, fused with RRF) turns last year's receipts into a `REPEAT OFFENDER ×N` verdict, and one repeat offender gets a 3 × 30-minute resurrection plan.

**Longer description**

I can explain why a pull request sat open for a week. It's harder to explain why I keep abandoning the same fix every December. A list of open tabs loses that history.

Krampus wakes on a Fly.io Sprite at 23:59 KST, checkpoints the ledger and reads public activity through the GitHub OAuth connector. Its Control Room puts a rule, a measurement and an evidence link beside each verdict — including what got excluded and why.

The Pinecone BYOK connector stores receipts by year (y2023–y2026) and answers one hybrid search per naughty item per past year. The Repeat Offender Docket links each accepted year to its search call ID and explains every rejected match. Forgiving an item snapshots the ledger first, marks the receipt forgiven (and re-upserts the Pinecone document as `status: "forgiven"`), and `undo forgive` restores the original receipt hash from the checkpoint.

Krampus picks one open repeat offender for three 30-minute sessions and drafts an issue for me to review (it never opens issues). Eight self-checks grade the evidence and the receipt from measured values only.

**Live run on 2026-12-28 (KST)** — Fly.io Sprite `krampus-1` (org `mg-444`, Free plan), GitHub OAuth + Pinecone BYOK connectors:
- `SELF-GRADE 8/8 PASS` (`./krampus verify` exit 0; SV1 112/112 evidence links reachable, SV2 0/54 false positives, SV5 9/9 repeat verdicts backed by Pinecone search matches, SV8 0/432 numbers outside the ledger)
- 54 naughty · 58 nice · 125 excluded · 9 repeat offenders · badge `REPEAT OFFENDER ×4` (`mg-mg-mg/sample-quiet-repo`, since 2023)
- Adapters: `github: ok · oauth-connector · 242 requests · 0 failures` · `pinecone: ok · documents · 168 requests · 0 failures` (per run; no vector fallback needed)
- Pinecone index `krampus` (document index, managed, aws us-east-1): `documents.upsert` 202 (`y2023` 8, `y2024` 9, `y2025` 75, `y2026` 112) · `documents.search` 200 (text + embed, RRF, filter `repo`, top_k 5)
- Live forgive → undo: `krampus forgive n:mg-mg-mg/sample-repo:commit:3922971` (v1 → v2, `sha256:0e6ce30f180d…` → `sha256:d04af396559f…`, checkpoint `cp-20261228-081258`) → `krampus undo forgive cp-20261228-081258` restored v1 with the identical receipt hash
- Nightly automation `krampus-nightly`: cron `59 23 * * *` Asia/Seoul, exec `after: sleep_if_woken`; first trigger `run-20261228-1711` exit 0 in 68.8 s, next run 23:59 KST

**Code** · https://github.com/mg-mg-mg/krampus
**Demo** · video `docs/demo-90s-script.md` (90.5 s · 1280×720 · 4.2 MB, recorded from the live public Control Room; upload URL pending) · live Control Room `https://http--krampus-1--default--mg-444.sprites.app/` (**public** — no login; anonymous HTTP 200 verified 2026-12-28 17:30 KST)

## Share drafts

Replace the placeholders before posting. Keep `Live setup pending` out of the post — the live run is done (see [live verification](live-verification.md)). Label any video footage as live Sprite or local fixture.

### X

Santa checks his list twice. Krampus checks every year: Official Coal Receipts for stale GitHub work — 54 naughty, 9 repeat offenders, REPEAT OFFENDER ×4, self-grade 8/8 on a Fly.io Sprite. https://http--krampus-1--default--mg-444.sprites.app/ https://github.com/mg-mg-mg/krampus https://youtu.be/XXXXXXXXXXX @flydotio

(~271 X-weighted characters with the demo URL placeholder — recount before posting. The first link is the live public Control Room; the demo MP4 is attached at `docs/demo-90s-script.md` until uploaded.)

### Bluesky

I left a TODO for next December. Krampus brought receipts. It runs on a Fly.io Sprite, reads my public GitHub through the OAuth connector, stores every year's receipts in Pinecone and finds the repeat offenders — 54 naughty, 9 repeat, 8/8 self-grade on the live run. Forgive is one command and undo restores the same hash. Hack-mas with @flydotio. [DEMO VIDEO] [REPO]

### LinkedIn

Which unfinished project keeps coming back every year? For Hack-mas I built Krampus to answer that question from public GitHub activity. It runs nightly at 23:59 KST on a Fly.io Sprite, stores every year's Official Coal Receipts in a Pinecone document index through the Sprites connector, and uses hybrid search to stamp the repeat offenders: 54 naughty, 9 repeat offenders (REPEAT OFFENDER ×4), SELF-GRADE 8/8 PASS on the live run. One offender gets a 90-minute plan split across three sessions. @flydotio

[DEMO VIDEO] [REPO]

### Reddit · r/SideProject

**Title** · I built a Christmas terminal that prints coal receipts for stale pull requests

Krampus compares this year's unfinished GitHub work with earlier receipts stored in Pinecone. I wanted to see why a match was rejected as much as why it counted — the docket shows each year's search call and score. The demo walks through the evidence and a reversible pardon. On the live Sprite run: 54 naughty, 9 repeat offenders, 8/8 self-grade. What would you count as the same unfinished task across two years?

Built for Hack-mas with @flydotio. [DEMO VIDEO] [REPO]

## Official submission form (checked 2026-12-28 17:50 KST — not submitted)

- URL · https://docs.google.com/forms/d/e/1FAIpQLSfyfa0GMCBakU0rt54H54aFKYaVroS7R0yL96fNtbItREuRxg/viewform — “Hackmas: submit your agent”, linked from https://fly.io/hackmas/ (“How to submit” / `#hackmas-submit`). Due 11:59 PM Pacific, January 1; winners by January 7.
- Fields · (1) Google account email (prefilled) · (2) Fly.io account email if different · (3) **What is your agent called?** \* · (4) **What does your agent do? A sentence or two is perfect.** \* · (5) **Which Sprites connector (or connectors) did you use?** \* · (6) Is there anything else you'd like the judges to know?
- Answers to prepare: (3) `Krampus` · (4) the One-line pitch above · (5) `GitHub OAuth connector and Pinecone API-key connector (Sprites connectors)` · (6) code link `https://github.com/mg-mg-mg/krampus`, live Control Room `https://http--krampus-1--default--mg-444.sprites.app/`, demo video link, `SELF-GRADE 8/8 PASS` live run 2026-12-28.

## Submission checklist

Use the [official Hack-mas rules](https://fly.io/hackmas/) for eligibility and submission.

- [x] Built during Hack-mas. First commit `41f447b` at `2026-12-26T17:18:46+09:00`.
- [x] Demonstrate the agent running on Fly.io Sprites. Sprite `krampus-1`, live audit `run-20261228-1713`, `SELF-GRADE 8/8 PASS`.
- [x] Prove at least one Sprites connector. Both GitHub OAuth and Pinecone BYOK captured (`connectors.txt`, `run.adapters`, P5 call log). Credentials stay in the gateway.
- [ ] Submit a working code link, demo link and the one- or two-sentence description. (Code link ready; demo video recorded at `docs/demo-90s-script.md`; upload URL + official form URL to confirm.)
- [ ] Publish one share post with a short demo and tag @flydotio. Save the post link.
- [ ] Confirm one entry per developer and compliance with the Fly.io Terms of Service.
- [x] Use team **mg_nomad / Independent**. Omit company affiliations and personal contact info from public copy.

## Prize targeting

- **Pinecone partner prize · Apple AirPods Pro 3** requires building with the Pinecone connector. Show the adapter strip (`pinecone: ok · documents · 168 requests`), P5 documents upsert and search calls, and the Pinecone search call IDs behind P4's `REPEAT OFFENDER ×4` (`pc-683`, `pc-684`, `pc-685` on the first 8/8 run).
- **Ugliest Sweater Award** covers interface, design or concept. Lead with the stamped receipt and the Krampus Control Room.
- **Grand Prize / Second Place** are general awards. Show the full path from a nightly audit to a reversible decision and a concrete plan.

## Deadlines

| Milestone | When |
|---|---|
| Internal goal | 2027-01-01 12:00 KST |
| Internal safe cut | 2027-01-01 17:00 KST |
| Submissions close | Before midnight PST at the end of Friday 2027-01-01, equivalent to 2027-01-02 17:00 KST |
| Winners announced by email | January 4–7, 2027 |

## Still unverified

- Demo video is recorded (`docs/demo-90s-script.md`) but not yet uploaded — its public URL (YouTube/X) is still pending. Official form URL confirmed (Google Form above); submission not sent.
- ~~The live Control Room URL is authenticated~~ — **made public 2026-12-28 17:30 KST** (`url_settings.auth = public`); anonymous `curl` HTTP 200, no secrets/emails/connection IDs in the HTML.
- Pinecone billing page not inspected (API key + index work; Starter plan is $0 by price page; no card was entered during this work).
