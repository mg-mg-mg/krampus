# Live verification checklist — the run that turns MOCK evidence into live evidence

## 1. Why this page exists

**Live run completed 2026-12-28 17:00–17:14 KST** on Fly.io Sprite `krampus-1` (org `mg-444`, Free plan, no card) with the GitHub OAuth connector and the Pinecone BYOK connector — evidence in §5 (local evidence bundle, not committed). A fixture audit
(`MOCK=1`, `run.sprite = "mock-local"`, MOCK banner) never counts as live evidence.
Before submission, run Krampus on Fly.io Sprites 2 with both GitHub OAuth and Pinecone BYOK.

> **2026-12-28 19:00 KST — quarantine (resolved 20:01 KST).** The 18:15 privacy review found that this first live ledger
> included private repositories (the adapter had no `visibility=public` filter). The Control Room was
> locked (`url_settings.auth = sprite`; anonymous `curl` → HTTP 302 to `sprites.dev/auth/sprite`),
> the private-exposing screenshots/video were removed from the repo, and the history was rewritten
> with `git filter-repo` (19:52 KST: `docs/screenshots/live`, `docs/demo/krampus-demo.mp4` removed;
> the private repository names and product name replaced; author kept; force-pushed `c269811` → `21ebb01`).
> The **public-only re-run** at 19:54–20:01 KST replaced that ledger — see §5b — and the page is
> public again (20:02 KST). Paths such as `state/evidence/fly-20261228/` are the operator's local
> evidence bundle and are not committed.

## 2. Prerequisites (human steps, ~15 min)

- Create a Fly.io account and a Sprite named `krampus-1`. A card is optional to start.
  Adding one activates $5/month of included usage on the [Free plan](https://fly.io/pricing/).
- Consent to the GitHub OAuth connector for @mg-mg-mg with public read access.
- Create a [Pinecone Starter account](https://www.pinecone.io/pricing/) ($0). Enter its API key
  directly in Fly dashboard → Connectors → Pinecone (BYOK). Under Access Configuration,
  turn “Allow all” off and allow Name Prefix `krampus-` or apply and allow the Sprite label
  `krampus`. Never paste the key into chat, the repo or the Sprite.
- A model connector (OpenRouter managed or Codex) is optional. Templates render every
  sentence today, using numbers from the ledger.
- Inside the Sprite, open the project checkout with Bun 1.4.x on PATH and run
  `bun install --frozen-lockfile`. Serve only `/home/sprite/krampus/public/` through the
  web service. Keep the ledger, logs, checkpoints and raw responses private.

## 3. Runbook (inside the Sprite `krampus-1`)

1. **Discover both connectors off camera.** Record only `match: connected` and each
   `connector.gateway_base_url` with the ID replaced by `<connection_id>`.
   Never record the connection ID or save unfiltered discovery output.

   ```sh
   sprite-env connectors find github
   sprite-env connectors find pinecone
   ```

2. **Run the live audit.** Use a dedicated live data directory. Capture the summary and
   save the ledger and evidence before making changes.

   ```sh
   unset MOCK
   export KRAMPUS_ROOT=/home/sprite/krampus
   ./krampus audit --explain --verify --ledger /home/sprite/krampus/ledger.json
   ```

   Look for `mode sprite`, `sprite krampus-1`, no mock banner and `SELF-GRADE 8/8 PASS`.
   The healthy adapter summary is `github: ok · oauth-connector · … | pinecone: ok · documents · …`.
   The CLI prints `adapters      github: ok · … | pinecone: ok · documents · …` with counts.
   Confirm GitHub's `oauth-connector` transport in `run.adapters`.

3. **Recompute the checks.** Capture all eight results and exit code 0. The audit command
   alone can exit successfully with a failing grade.

   ```sh
   ./krampus verify --ledger /home/sprite/krampus/ledger.json --evidence /home/sprite/krampus/evidence/
   echo $?
   ```

4. **Prove reversibility.** Substitute the full open naughty ID from P3 and the checkpoint
   printed by forgive. Refresh P7 after each command and capture both rows. Compare the
   restored receipt hash with the original. Undo restores the local ledger and retains
   the history. It does not reverse the Pinecone upsert.

   ```sh
   ./krampus forgive 'n:<your real item id>'
   ./krampus undo forgive '<checkpoint_id>'
   ```

   For a **mock-only rehearsal** on a local machine, use a fresh fixture root and
   the ID from its P3. This changes the fixture ledger.

   ```sh
   MOCK=1 ./krampus audit --root /tmp/krampus-demo
   MOCK=1 ./krampus forgive 'n:<fixture item id>' --root /tmp/krampus-demo
   ```

5. **Register the nightly Sprites automation** for 23:59 KST daily (14:59 UTC) in the
   Sprites automation controls (`docs.fly.io/sprites/sprites-2/automations`). The agent
   command to schedule is the one below, run from the checkout with MOCK unset; run it
   once by hand first so P6 shows a `trigger: automation` run, then save the schedule.
   Confirm P6's next `NEXT RUN` stamp and check the automation history for wake,
   execution and return to sleep. The predicted stamp alone cannot prove registration.

   ```sh
   ./krampus audit --trigger automation --explain --verify --ledger /home/sprite/krampus/ledger.json
   ```

6. **Capture the Control Room** at the per-service URL of the `krampus-1` web service.
   Save 1440×900, 1280×800, 390×844 and 360×800 screenshots. At each size check for
   no horizontal scroll, a readable stamp, both adapters OK and a visible forgive flow.
   Record any degraded state and its cause.

7. **Tune flaky connections** only as needed. Record overrides and rerun steps 2–3.
   `KRAMPUS_HTTP_TIMEOUT_MS` defaults to 15000 (clamped to 1000–60000).
   `KRAMPUS_RETRY_MAX_ATTEMPTS` defaults to 3 including the first attempt (1–6).
   `KRAMPUS_RETRY_BASE_MS` and `KRAMPUS_RETRY_MAX_MS` default to 500 and 4000.

## 4. What the adapters do on failure (expected behaviour table)

| Symptom | Detected as (`failure_kind`) | Automatic behaviour | What you must do |
|---|---|---|---|
| HTTP 401 | `unauthorized` | No retry. Identity failure stops the audit with `GitHub connector: GET /user failed — unauthorized (HTTP 401). Reconnect the GitHub connector (sprite-env connectors find github) and rerun.` | Reconnect GitHub OAuth and repeat discovery. |
| Plain HTTP 403 | `forbidden` | No retry. GitHub records the blocked repo in `forbidden[]` and continues with other repos. Pinecone documents calls switch to `vector-fallback`, creating `krampus-vec` if needed with deterministic 512-dimensional local hash embeddings. The failed call stays in P5. | Check the Sprite name prefix `krampus-` and scopes. |
| HTTP 403 with `x-ratelimit-remaining: 0` or “rate limit” body, or HTTP 429 | `rate_limited` | Retry using `Retry-After`, then `x-ratelimit-reset` if needed, capped at `KRAMPUS_RETRY_MAX_MS`. GitHub stops immediately on zero remaining quota. Unstarted selected repos get status 429 in `forbidden[]` and the snapshot records a warning. Pinecone records the final status. A final documents 403 also triggers fallback. | Wait for reset and rerun. No missing activity is fabricated. |
| HTTP 404 | `not_found` | No retry. Blocked documents paths trigger vector fallback. The Sprite supplies the embedding function. | Check policy and API version. |
| HTTP 408 or 5xx | `server_error` | Retry with capped exponential backoff (500 → 1000 → … ms by default) absent server timing hints. | Rerun later if failures persist. |
| Timeout or network error | `timeout` or `network` | Retry up to `KRAMPUS_RETRY_MAX_ATTEMPTS`. OTel logs `adapter.retry` events. Persistent Pinecone errors appear as `http_status: 0` in evidence. | Check connectivity or raise `KRAMPUS_HTTP_TIMEOUT_MS`. |
| Non-JSON 2xx body such as gateway HTML | `invalid_response` | Retry. Persistent errors count as adapter failures. Index discovery stops on failure. SV6 checks status and files only, so a 2xx error body alone may still pass. | Inspect P5 digests and failure kinds even on 8/8. Fix the gateway and rerun. |
| Partial GitHub snapshot | Underlying call kind or exhausted quota | After successful identity lookup the audit can still produce a ledger. Snapshot `warnings[]` describe failures. Look for `forbidden[]` entries among P3 exclusions and SV4 counts. | Inspect excluded rows and rerun after restoring access. |

## 5. Evidence to record (table to fill after the live run)

Use KST and record actual call IDs (`pc-001` onward). For an existing index mark
creation as skipped and cite the list response. Keep redacted raw responses in
`evidence/raw/` and share only reviewed digests. GitHub calls are separate from the
Pinecone call log. Record sanitized GitHub request results from gateway diagnostics.

| Item | Command/path | Timestamp (KST) | Result | Where stored |
|---|---|---|---|---|
| Connector discovery | `sprite-env connectors find github` · `find pinecone` | 2026-12-28 16:59 | both `match: connected`; gateway `http://sprite.internal/v1/gateway/{github,pinecone}/<connection_id>`; policy name prefix `krampus-` | `state/evidence/fly-20261228/connectors.txt` |
| Pinecone list | `GET /indexes` · `pc-001` (then `pc-170`, `pc-336`, `pc-502`, `pc-674`) | 2026-12-28 17:00–17:14 | HTTP 200; after creation `indexes: ["krampus"]` | `ledger-summary.json` (`call_stats`) · `raw/pc-674.json` |
| Pinecone create | `POST /indexes` — document index `krampus`, managed aws us-east-1, `body` embed `llama-text-embed-v2` + full_text_search, `title` full_text_search | 2026-12-28 16:56 (direct API, 201 → Ready); the first live audit found the index already present and skipped creation | `documents.upsert` 202 per batch: `y2023` 8, `y2024` 9, `y2025` 75, `y2026` 96 + 16 documents | `raw/pc-678.json` · `audit-live-third-run-after-parser-fix-8of8.txt` |
| Upsert | `documents.upsert` · `pc-675`–`pc-679` (latest run) | 2026-12-28 17:14 | HTTP 202 · `upserted_count` 8/9/75/96/16 · `usage.embed_total_tokens` reported | `raw/pc-675.json` · `raw/pc-678.json` · `calls.jsonl` |
| Hybrid search or vector query | `documents.search` (text + embed, fusion rrf include_scores, filter repo, top_k 5) · `pc-680`–`pc-841`; badge calls `pc-683`–`pc-685` (top repeat repository, name withheld while quarantined; y2023/y2024/y2025) | 2026-12-28 17:14 | HTTP 200 · one match per namespace, `_score` 0.032786883, anchor `same_repo_keyword`; `usage.read_units` 1 · `egress_bytes` 209 · `embed_total_tokens` 23 | `raw/pc-683.json`–`pc-685.json` · `ledger-summary.json` (`repeat_items`) |
| GitHub identity and repositories | `GET /user` · `GET /user/repos?type=owner&sort=pushed` + pulls/issues/commits per repo via gateway | 2026-12-28 17:00–17:14 | 242 requests per run, 0 retries, 0 failures, `oauth-connector`, identity `mg-mg-mg`, rate limit remaining 4,640 | `ledger-summary.json` (`run.adapters`) · `verify.txt` |
| Live Control Room URL and four screenshots | `https://http--krampus-1--default--mg-444.sprites.app/` — was **public** 17:30–18:55 KST (`url_settings.auth = public`); **locked again at 18:55 KST** (`PUT /v1/sprites/krampus-1` `url_settings.auth = "sprite"`; anonymous `curl` → HTTP 302, `sprites.dev/auth/sprite`; `/evidence/` → HTTP 302). Screenshots were captured at 17:14 while the page was authenticated at the service URL (not published: they showed quarantined repo names) | 2026-12-28 17:14 (screenshots) · 17:30 (public) · 18:55 (locked) | 1440×900 · 1280×800 · 390×844 · 360×800 → no horizontal scroll, `SELF-GRADE 8/8 PASS`, `REPEAT OFFENDER ×4`, adapter strip OK, P7 forgive flow visible, no MOCK banner | local evidence bundle (not committed) |
| Audit and grade | `./krampus audit --trigger automation --explain --verify --ledger /home/sprite/krampus/ledger.json` (manual run 17:00; automation runs 17:11 and 17:13) | 2026-12-28 17:00–17:14 | `run.sprite = "krampus-1"`, `run.trigger = "automation"`, github ok oauth-connector 242 req · pinecone ok documents 168 req, 54 naughty · 58 nice · 125 excluded · 9 repeat offenders, badge `REPEAT OFFENDER ×4` (top repeat repository, name withheld), `SELF-GRADE 8/8 PASS`, `./krampus verify` exit 0 (SV1 112/112 · SV2 0/54 · SV3 reproducible · SV4 125/125 · SV5 9/9 · SV6 all 2xx · SV7 0 · SV8 0/432) | `ledger-summary.json` · `verify.txt` · `audit-live-third-run-after-parser-fix-8of8.txt` |
| Undo | `krampus forgive <item_id>` (id withheld) → `krampus undo forgive cp-20261228-081258` | 2026-12-28 17:12–17:13 | forgive: v1→v2, hash `0e6ce30f180d…`→`d04af396559f…`, checkpoint `cp-20261228-081258`, call `pc-673` (status "forgiven" upserted to y2026, forgiven_count 1); undo: `✓ restored · ledger v1 · hash sha256:0e6ce30f180d… (identical)`, item back to `open`; history kept (`forgiveness_log` 1, checkpoints pre-forgive + undo-forgive). By design undo does not reverse the Pinecone upsert; the 17:13 automation run re-upserted the open document | `forgive.txt` · `undo.txt` · `ledger-summary.json` |
| Automation | `PUT /v1/sprites/krampus-1/automations/krampus-nightly` → cron `59 23 * * *` Asia/Seoul, exec `/bin/sh -lc 'cd /home/sprite/krampus && ./krampus audit --trigger automation --explain --verify --ledger /home/sprite/krampus/ledger.json'`, `after: sleep_if_woken`, timeout 600 | 2026-12-28 17:11 | created 17:11 · manual trigger `run-20261228-1711` exit 0 (68.8 s, finished 17:12:40) · second run 17:13 · `next_run_at` 2026-12-28T14:59:00Z = 23:59 KST · next runs listed through 2027-01-01 | `automation.json` · `sprite.txt` |
| First commit | `git log --format=%cI \| tail -1` | — | `41f447b` `2026-12-26T17:18:46+09:00` (≥ 12-26 17:00 KST); Sprite checkout at `96a0c58` | `git log` |

> **2026-12-28 19:00 code changes (after this first live run):** `src/github-live.ts` now sends
> `/user/repos?type=owner&sort=pushed&visibility=public` and drops any entry without `private === false`;
> `SV1` performs an anonymous HEAD on github.com (no token, no cookie); `SV6` grades only the current
> run's calls (`run.call_ids`) and earlier runs fold into P5 `HISTORY (not graded)`; `run.repo_scope`
> records the 40-repo activity cap. These numbers (SV6 841/841 etc.) belong to the superseded ledger.

## 5b. Public-only re-run — 2026-12-28 19:54–20:02 KST (superseded by §5c)

Old runtime data (`ledger.json`, `public/`, `evidence/`, `checkpoints/`, `logs/`) was copied to
`/home/sprite/backup-pre-public-20261228/` and removed, the Sprite checkout was reset to `21ebb01`
(`origin/main` after the history rewrite), and `mg-mg-mg/alchemy-university` was made public (19:51 KST,
anonymous HTTP 200). The day before, `mg-mg-mg/krampus-demo-sandbox` was created public with one
`TODO` commit (`b39c2b7`). Then, inside Sprite `krampus-1`:

| Step | Command / path | Result |
|---|---|---|
| audit | `./krampus audit --trigger automation --explain --verify --ledger /home/sprite/krampus/ledger.json` | sprite `krampus-1`, trigger `automation`, ledger v1 · 7/7 steps ok · `github: ok · oauth-connector · 134 requests · 0 retries · 0 failures` · `pinecone: ok · documents · 10 requests · 0 retries · 0 failures` · `repo_scope` returned 40 / audited 40 (cap 40) |
| verdicts | ledger v1 (`run-20261228-1954`) | 2 naughty · 52 nice · 14 excluded · 0 forgiven · 1 repeat offender. Naughty: `n:mg-mg-mg/alchemy-university:repo:repo` (N4 — 1105 days since push, 1015 past the 90-day line) and `n:mg-mg-mg/krampus-demo-sandbox:commit:b39c2b7` (N3 — `TODO: wire up the demo checklist`). **Private repositories: 0.** |
| repeat | `pc-005`–`pc-010` hybrid searches (y2023, y2024, y2025 × 2 naughty items) | alchemy-university: y2023 `no_match` (created 2023-12-19) · y2024 ✓ `same_repo_keyword` doc `434f825f2a97a59c` score 0.032786883 (pc-006) · y2025 ✓ same doc (pc-007) → `FLAGGED IN 3 YEARS (2024–2026)` · **`REPEAT OFFENDER ×3`**. Sandbox: 0 past-year matches → `FLAGGED IN 1 YEAR (2026)`. |
| grade | P2 | `SELF-GRADE 8/8 PASS` — SV1 54/54 anonymous links (100%) · SV2 0/2 · SV3 reproducible · SV4 14/14 · SV5 1/1 · SV6 10/10 · SV7 secrets 0 · SV8 0/224 |
| plan | P7 | **archive plan** · `mg-mg-mg/alchemy-university` · 3 × 30 min · weight 0.160 = priority(0.550) × [0.4·recency(0.000) + 0.4·neatness(0.35) + 0.2·(3/4)] · issue draft (draft only) |
| forgive | `./krampus forgive n:mg-mg-mg/krampus-demo-sandbox:commit:b39c2b7 --ledger /home/sprite/krampus/ledger.json` | ✓ forgiven · ledger v1→v2 · `sha256:c7fbb209020fa…` → `sha256:8813b1c133579…` · checkpoint `cp-20261228-110105` (`pre-forgive`) · call `pc-011` (HTTP 202, y2026 upsert, 1 doc). Final counts: 1 naughty · 52 nice · 15 excluded · **1 FORGIVEN** · 1 repeat offender → page shows `FORGIVEN 1`, no undo record |
| grade (after forgive) | ledger v2 | `SELF-GRADE 8/8 PASS` — SV4 15/15 · SV6 1/1 (this run's call only: pc-011) · SV1 54/54 · SV7 0 · SV8 0/224 |
| scan | `public/index.html` (105,378 B) + `public/evidence/` 11 digests + `ledger.json` | 47 private repository names → 0 hits · retired product name 0 · emails 0 · `pcsk_` / `Bearer` / `ghp_` / `github_pat_` / JWT 0 · every `mg-mg-mg/*` reference is one of the 40 public repositories |
| public switch | `PUT /v1/sprites/krampus-1` `{"url_settings":{"auth":"public"}}` | HTTP 200 · anonymous `curl` → **HTTP 200**, 105,378 B (sha256 `c1a02d7f…`, identical to the scanned snapshot) · `https://krampus-1-capeo.sprites.app/` → 200 same bytes · `/evidence/2026-12-28T10-55-45Z-pc-006-documents-search.json` → 200 |
| screenshots | `docs/screenshots/live/` — 17 PNG | 1440×900 · 1280×800 · 390×844 · 360×800 + panel crops → no horizontal scroll, `REPEAT OFFENDER ×3`, `FORGIVEN 1`, `SELF-GRADE 8/8 PASS`, no MOCK banner |
| demo video v2 | `docs/demo/krampus-demo.mp4` | 90.4 s · 1280×720 · H.264 high yuv420p · 25 fps · 5.0 MB · recorded from the public page (2026-12-28 20:01 KST state) |
| cost | Sprites Free plan + Pinecone Starter | $0.00 (no card) |

## 5c. First automatic run — 2026-12-28 23:59 KST (current live state)

`krampus-nightly` woke the sleeping Sprite at 23:59:01 KST and ran
`./krampus audit --trigger automation --explain --verify --ledger /home/sprite/krampus/ledger.json`
(run `run-20261228-2359`, 69,183 ms, 7/7 steps ok). Checked anonymously 2026-12-29 11:05 KST.

| Step | Result |
|---|---|
| checkpoint | `cp-20261228-145901` (`pre-run`, v2 → v2) |
| verdicts | unchanged — ledger v2 → v2 (same input, same hash) · 1 naughty · 52 nice · 15 excluded · 1 forgiven · 1 repeat offender · `REPEAT OFFENDER ×3` · `FORGIVEN 1` |
| grade | `SELF-GRADE 8/8 PASS` — SV1 54/54 · SV2 0/2 · SV3 reproducible · SV4 15/15 · SV5 1/1 · SV6 10/10 (this run: `pc-012`–`pc-021`; y2024/y2025 hits `pc-017`, `pc-018`) · SV7 0 · SV8 0/224 |
| adapters | github ok · oauth-connector · 134 requests · 0 retries · 0 failures · rate limit 4,759 · pinecone ok · documents · 10 requests · 0 retries · 0 failures |
| page | anonymous `curl` → **HTTP 200**, 113,517 B, sha256 `ad41850a8c580217ee3e59a46409bf7ea4043bd74ed23c1d3651230e4014803f` · 21 evidence digests linked (`pc-001`–`pc-021`, all HTTP 200) |
| scan (2026-12-29 11:05 KST) | `public/index.html` + 21 `public/evidence/*.json`: private repository names 0 · emails 0 · `pcsk_` / `ghp_` / `github_pat_` / `Bearer` / `api-key` 0 · retired product name 0. Only `public/index.html` and `public/evidence/*.json` are served (`/ledger.json`, `/logs/otel.jsonl`, `/evidence/raw/*`, `/checkpoints/*` → 404) |
| next run | 2026-12-29 23:59 KST |

## 5d. Pre-submission audit — 2026-12-29 (source fix, local)

Read-only audit with the new skills (Cloudflare security-audit guidance mode, impeccable 4.13.22, emilkowalski skills) before the Hack-mas deadline. Measured on the live page and the repo at `3e1e5c3`:

- **P1 TOP EVIDENCE text was invisible** — `span.age` (ivory `#F4ECD8`) on the ivory receipt (`#F4ECD8`) = contrast **1.00:1** (desktop + mobile). Now `.receipt .age{color:var(--ink)}` → **14.78:1**.
- **`<details><summary>` keyboard focus was invisible** — UA default `auto 1px rgb(16,16,16)` on `#17171E` = **1.07:1** (WCAG 2.4.7), while links had a 3 px phosphor ring. Now `details summary:focus-visible{outline:3px solid var(--phosphor);outline-offset:2px}` (13.38:1) and summaries are 26 px tall (was 22 px, WCAG 2.5.8).
- **Head hardening** — CSP meta `default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`, `referrer no-referrer`, description + Open Graph tags, and a data-URI SVG favicon (removes the `/favicon.ico` 404; still 1 request, 0 external).
- **Unchanged positives** — 0 inline scripts / 0 `on*` handlers; every GitHub-sourced string goes through `esc()` and every link is restricted to `https://github.com/`; zod enums guard every non-escaped numeric/enum interpolation; repo history has 0 private names / 0 retired product name / 0 secrets; 10 commits all authored/committed by `Mingyun Chae`.
- Tests: **113 pass**, typecheck + lint + fmt clean. After the source fix the page must be re-rendered on the Sprite (`krampus render --ledger /home/sprite/krampus/ledger.json --out /home/sprite/krampus/public/index.html`) so the live HTML carries the fix.
- **Form resubmission**: the Hack-mas Google Form has response editing disabled (confirmation shows only "Submit another response", no "Edit your response") and the rules do not state edit/resubmit. The form response was not touched; the linked repo and live URL are improved in place before the deadline.

## 6. Exit criteria (과락 ② satisfied)

- [x] Fill every row from a real Sprite run. Confirm `krampus-1`, never `mock-local`, and no MOCK banner.
- [x] Confirm real request counts for GitHub (`oauth-connector`) and Pinecone (`documents` or `vector-fallback`) in `run.adapters`.
- [x] Locate ≥1 `documents.upsert` and ≥1 `documents.search` (or `vectors.upsert` and `vectors.query`) with HTTP 2xx, valid responses and evidence files on disk.
- [x] P2 shows `SELF-GRADE 8/8 PASS`. Document any failure, fix it and rerun. Retained non-2xx calls fail SV6 even when fallback succeeds.
  - First live run: 7/8 — SV5 failed with 0 repeat offenders (nothing to back; fresh namespaces). Rerun: same, because the live `2026-10` search response returns requested fields at the top level of each match and the parser only read nested `fields`/`metadata`, so every match was `rejected_other_repo`. Fixed in `parseSearchMatches` (+ regression test); third run: 8/8 PASS, SV5 9/9.
- [x] Capture all four screenshots and register the automation.
- [x] Public-only re-run (2026-12-28 19:54–20:01 KST, §5b): 2 naughty → `FORGIVEN 1`, `REPEAT OFFENDER ×3`, `SELF-GRADE 8/8 PASS`, private repositories 0, anonymous HTTP 200 after the 20:02 KST public switch. (The 17:00–17:14 KST run above is superseded.)

**Unit tests, MOCK=1 runs and the local `scripts/e2e-mock.sh` do not satisfy this criterion.**

## 7. Troubleshooting quick table

The CLI prefixes these messages with `krampus: `. Substitute the reported kind and status.

| Error | Meaning and action |
|---|---|
| `GitHub connector: GET /user failed — <kind> (HTTP <status>). Reconnect the GitHub connector (sprite-env connectors find github) and rerun.` | GitHub identity lookup failed before collection. Check the kind in §4, renew consent for 401 and confirm discovery. |
| `Pinecone connector: GET /indexes failed — <kind> (HTTP <status>). Check the connector policy (name prefix krampus-) and the API key.` | Index listing failed before documents access. Check the Sprite's access rule and key in the dashboard. Vector fallback cannot bypass index discovery. |
