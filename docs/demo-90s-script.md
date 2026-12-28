# Krampus in 90 seconds

**Format**  
90 s · 1920×1080 or 1440×900 screen capture plus terminal · optional voiceover · no music needed.  
Use the **LIVE Sprite run** for the final recording. Keep `MOCK RUN — LOCAL FIXTURES` on screen throughout any `MOCK=1` shot, including terminal inserts.

**Rendered** — v1 (90.5 s · 1280×720 · 4.2 MB, recorded 2026-12-28 17:45 KST) was **withdrawn** from the repo because it showed repository names from the quarantined live ledger. **v2 is pending** the public-only re-run: record from the locked-until-public Control Room once the ledger contains public repositories only, then check the new page (sticky TOC, P4 reconstructed notice, P5 latest run + HISTORY, `FLAGGED IN N YEARS` label).
Chapters: 01 The Coal Receipt (0:00) · 02 Which Years Counted — And Why (0:15) · 03 Nightly Checkpoint → Search Result (0:40) · 04 Forgive → Undo (1:00) · 05 Three Half-Hour Steps (1:15).
Captions C1–C5 as below; S4 shows the live forgive/undo output beside the P7 log rows (FORGIVEN fg-001 → UNDONE → FORGIVEN fg-002, identical hash).

## Shot list

Use the actual ledger values throughout. The ×4 storyboard assumes the run supports those years,
a successful hybrid search and an 8/8 grade. Replace any unsupported example with the observed result.
Commands in the first three shots are excerpts from the recorded run.

| Shot | Time | Screen | On-screen caption | Spoken line (optional) | Command shown |
|---|---|---|---|---|---|
| S1 | 0:00–0:15 | Control Room top. Hold on P1 Official Coal Receipt, `REPEAT OFFENDER ×N`, `Pinecone hybrid search · y… · call pc-…` and both OK adapter chips. | C1 · Santa checks his list twice. Krampus checks every year. | “That pull request has earned coal three years running.” | `./krampus audit --explain --verify` |
| S2 | 0:15–0:40 | P3 Judgment Ledger. Point out naughty, nice and excluded rows, rule chips and evidence links. Follow one item into P4 Repeat Offender Docket: point out the `RECONSTRUCTED PAST YEARS` notice and `FLAGGED IN N YEARS (…)` label, compare adopted ✓ (reconstructed) and rejected ✗ years, then show P2 self-grade 8/8. | C2 · Which years counted, and why? | “Follow the evidence to see why one year missed the cut.” | `./krampus verify --ledger /home/sprite/krampus/ledger.json --evidence /home/sprite/krampus/evidence/` |
| S3 | 0:40–1:00 | P6 Night Shift. Show WOKE 23:59 KST, checkpoint first and the steps. Cut to P5 Pinecone Evidence: the latest run's calls by default (earlier runs inside `HISTORY (not graded)`), HTTP status and raw digest links. Open the digest for S1's search ID. | C3 · From the nightly checkpoint to the search result | “Here’s the exact search behind that stamp.” | `./krampus audit --trigger automation --explain --verify` |
| S4 | 1:00–1:15 | Terminal → refresh P7 after each command. Hold FORGIVEN with new version, hash and checkpoint. Zoom into UNDONE (checkpoint `cp-…-undo`) and “receipt hash back to … (identical to pre-forgive)”. Forgive again. | C4 · Forgive → undo → forgive again | “Watch the original receipt hash come back.” | `krampus forgive n:…` → `krampus undo forgive cp-…` → `krampus forgive n:…` |
| S5 | 1:15–1:30 | P7 resurrection (or archive) plan, 3 × 30 min and issue draft (draft only). Scroll to P8 Reproduce. Hold the end card for three seconds. | C5 · github.com/mg-mg-mg/krampus · Built during Hack-mas 2026 · mg_nomad / Independent | “I get three half-hour steps and a draft I can choose to post.” | P8 · `krampus audit --explain --verify` |

## Recording checklist

- [ ] Have the [verified live ledger](live-verification.md), scheduled run, service URL and matching evidence open. Check that P7 has a plan. Pick a different open item for S4 so the plan stays visible.
- [ ] Prepare the real P3 item ID. Use the checkpoint printed in S4. Use `./krampus` if the CLI is outside PATH.
- [ ] Set a clean 1440×900 window, browser zoom 100%, terminal font size ≥ 16 and a visible cursor.
- [ ] Close notifications and unrelated tabs. Review terminal history and digests for sensitive content before recording. Confirm the ledger has public repositories only (C1 filter) and the page is public for the anonymous take.

## Editing and claims

Cut dead time during commands and refreshes. Keep the cursor still while viewers compare hashes.
Aim for 90 s ± 5 s and check the exported video for readable IDs and captions.

**Do** trace the same item across panels and use the measured grade, time and transport.
Every number comes from the ledger. **Don't** say “AI writes the numbers”, imply the issue was
published, call vector fallback hybrid search, or show API keys or connection IDs.

## If the Sprite is unavailable

Record a local fixture run with the MOCK banner clearly visible. Say “This is a local fixture
run. Live verification is pending.” Keep the mock label on every shot and show the actual
`MOCK=1` commands. Never pass fixtures off as live. Replace the footage after live verification.
