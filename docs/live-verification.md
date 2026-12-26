# Live verification checklist — the run that turns MOCK evidence into live evidence

## 1. Why this page exists

**0 live runs** as of the evening of 2026-12-26 KST, pending §2. A fixture audit
(`MOCK=1`, `run.sprite = "mock-local"`, MOCK banner) never counts as live evidence.
Before submission, run Krampus on Fly.io Sprites 2 with both GitHub OAuth and Pinecone BYOK.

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
| Connector discovery | Both `sprite-env connectors find` commands in §3 | | | |
| Pinecone list | `GET /indexes` · `evidence/calls.jsonl` | | | |
| Pinecone create | `POST /indexes` · `evidence/calls.jsonl` | | | |
| Upsert | `documents.upsert` or `vectors.upsert` · `evidence/calls.jsonl` | | | |
| Hybrid search or vector query | `documents.search` or `vectors.query` · `evidence/calls.jsonl` | | | |
| GitHub identity and repositories | `GET /user` and `GET /user/repos` | | | |
| Live Control Room URL and four screenshots | Per-service URL and §3 sizes | | | |
| Audit and grade | `ledger.json` · `run.sprite = "krampus-1"`, `run.adapters`, verify output | | | |
| Undo | P7 and checkpoint ID | | | |
| Automation | Schedule and P6 NEXT RUN | | | |
| First commit | `git log --format=%cI \| tail -1` | | | |

## 6. Exit criteria (과락 ② satisfied)

- [ ] Fill every row from a real Sprite run. Confirm `krampus-1`, never `mock-local`, and no MOCK banner.
- [ ] Confirm real request counts for GitHub (`oauth-connector`) and Pinecone (`documents` or `vector-fallback`) in `run.adapters`.
- [ ] Locate ≥1 `documents.upsert` and ≥1 `documents.search` (or `vectors.upsert` and `vectors.query`) with HTTP 2xx, valid responses and evidence files on disk.
- [ ] P2 shows `SELF-GRADE 8/8 PASS`. Document any failure, fix it and rerun. Retained non-2xx calls fail SV6 even when fallback succeeds.
- [ ] Capture all four screenshots and register the automation.

**Unit tests, MOCK=1 runs and the local `scripts/e2e-mock.sh` do not satisfy this criterion.**

## 7. Troubleshooting quick table

The CLI prefixes these messages with `krampus: `. Substitute the reported kind and status.

| Error | Meaning and action |
|---|---|
| `GitHub connector: GET /user failed — <kind> (HTTP <status>). Reconnect the GitHub connector (sprite-env connectors find github) and rerun.` | GitHub identity lookup failed before collection. Check the kind in §4, renew consent for 401 and confirm discovery. |
| `Pinecone connector: GET /indexes failed — <kind> (HTTP <status>). Check the connector policy (name prefix krampus-) and the API key.` | Index listing failed before documents access. Check the Sprite's access rule and key in the dashboard. Vector fallback cannot bypass index discovery. |
