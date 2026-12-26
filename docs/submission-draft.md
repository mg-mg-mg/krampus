# Hack-mas 2026 submission draft

## Form fields

**Project name**  
Krampus

**One-line pitch**  
Krampus turns stale GitHub work into coal receipts, finds repeat offenders across years and gives you a plan to finish one.

**Short description**  
Krampus audits public GitHub activity and issues an Official Coal Receipt for unfinished work. It searches past receipts in Pinecone, shows which years counted and suggests three half-hour steps to revive one project.

**Longer description**

I can explain why a pull request sat open for a week. It's harder to explain why I keep abandoning the same fix every December. A list of open tabs loses that history.

Krampus is designed to wake on a Fly.io Sprite at 23:59 KST, checkpoint the ledger and read public activity through the GitHub OAuth connector. The Control Room puts a rule, a measurement and an evidence link beside each verdict. It also shows what got excluded and why.

The Pinecone BYOK connector stores receipts by year. Hybrid search combines keyword and embedding matches. The Repeat Offender Docket links accepted years to search call IDs and explains rejected matches. I can forgive an item, then restore its original receipt hash from a checkpoint.

Krampus picks one open repeat offender for three 30-minute sessions and drafts an issue for me to review. Eight self-checks grade the evidence and the receipt. As of December 26, the local fixture run works. The live Sprite run is pending connector registration.

**Code** · [REPO] = https://github.com/mg-mg-mg/krampus  
**Demo** · [DEMO VIDEO] (URL pending)

## Share drafts

Replace the placeholders before posting. Keep the pending status until the [live checklist](live-verification.md) passes. Label any local footage.

### X

Santa checks his list twice. Krampus checks every year. My Hack-mas agent turns stale GitHub work into coal receipts and finds repeat offenders with Pinecone. Live setup pending. @flydotio [DEMO VIDEO] [REPO]

208 characters including spaces and placeholders. Recount after inserting the links.

### Bluesky

I left a TODO for next December. Krampus brought receipts. See which years counted, which matches got rejected and how undo restores the original hash. Hack-mas with @flydotio. Live setup pending. [DEMO VIDEO] [REPO]

### LinkedIn

Which unfinished project keeps coming back every year? For Hack-mas I built Krampus to answer that question from public GitHub activity. Each repeat verdict links to a search result, and one project gets a 90-minute plan split across three sessions. The local run works. Live Sprite verification is next. @flydotio

[DEMO VIDEO] [REPO]

### Reddit · r/SideProject

**Title** · I built a Christmas terminal that prints coal receipts for stale pull requests

Krampus compares this year's unfinished GitHub work with earlier receipts. I wanted to see why a match was rejected as much as why it counted. The demo walks through the evidence and a reversible pardon. What would you count as the same unfinished task across two years?

Built for Hack-mas with @flydotio. Local fixtures verified, live Sprite run pending. [DEMO VIDEO] [REPO]

## Submission checklist

Use the [official Hack-mas rules](https://fly.io/hackmas/) for eligibility and submission.

- [x] Built during Hack-mas. First commit `41f447b` at `2026-12-26T17:18:46+09:00`.
- [ ] Demonstrate the agent running on Fly.io Sprites.
- [ ] Prove at least one Sprites connector. Capture both GitHub OAuth and Pinecone BYOK. Credentials stay in the gateway.
- [ ] Submit a working code link, demo link and the one- or two-sentence description.
- [ ] Publish one share post with a short demo and tag @flydotio. Save the post link.
- [ ] Confirm one entry per developer and compliance with the Fly.io Terms of Service.
- [ ] Use team **mg_nomad / Independent**. Omit company affiliations and personal contact info from public copy.

## Prize targeting

- **Pinecone partner prize · Apple AirPods Pro 3** requires building with the Pinecone connector. Show the adapter strip, P5 documents upsert and search calls, and the Pinecone search call IDs behind P4's `REPEAT OFFENDER ×3` if the live results support it.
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

The live Sprite run, live connector calls, demo video URL and submission form URL are all pending verification. Do not claim any of them in a post until confirmed.
