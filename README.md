# Krampus — Official Coal Receipts and Repeat Offenders

**Santa checks his list twice. Krampus checks every year.**

**Live** — [Control Room](https://http--krampus-1--default--mg-444.sprites.app/) (*authenticated / locked* since 2026-12-28 19:00 KST after the privacy review — see [Status](#status--what-is-verified-and-what-is-not-yet)) · **Code** — [mg-mg-mg/krampus](https://github.com/mg-mg-mg/krampus) · **Demo video (90 s)** — v2 in production (v1 withdrawn, see Status)

![Official Coal Receipt — fixture run](docs/screenshots/coal-receipt-1440x900.png)

Krampus is a personal agent that runs on a [Fly.io Sprite](https://fly.io/sprites). Every night at
23:59 KST it wakes up, audits your **public** GitHub activity, and issues an **Official Coal Receipt**
for every promise you left open — an unmerged PR, a forgotten issue, a `TODO` you will never do, a
repository that went quiet. Every receipt carries a link to its evidence and a sentence that cites
the rule and the measurement.

Then it does the part no other year-end agent does: it **remembers**. Each receipt is stored in a
[Pinecone](https://www.pinecone.io/) document index through a Sprites connector. On every run
Krampus searches past-year receipts (hybrid search: BM25 text + embeddings, fused with RRF) and
finds the promises you broke before — **REPEAT OFFENDER ×4** means the same repo was flagged in
4 years (2023–2026). Past years are **reconstructed** from your GitHub timeline as of 31 December
of each year (not stored runs); the page says so on P4, and only N4 (dormant repo) repeats this way.
The years it did **not** count are shown too, with the reason: an auditable, falsifiable verdict.

Forgiving is one command, and it is reversible: `krampus forgive` snapshots the ledger into a
checkpoint first, marks the receipt forgiven (and the Pinecone document `status: "forgiven"`), and
`krampus undo forgive` restores the snapshot — same version, same receipt hash. Finally, Krampus
picks **one** repeat offender worth acting on and writes a 3 × 30-minute plan with an issue draft
(draft only — Krampus never opens issues for you). An item two years or more past its rule's line
gets an **archive plan** instead of a revival plan.

**Privacy first.** The live GitHub adapter requests `visibility=public` from `/user/repos` and
drops every entry that is not explicitly `private === false` (double defence). Private repositories
never reach the ledger, the HTML or the evidence bundle. `SV1` checks each evidence link
anonymously (no token, no cookie), which is what a judge actually sees.

Everything is visible in one page: the **Krampus Control Room** (`public/index.html`, self-contained,
no external requests) with 8 panels, a sticky table of contents, a judgment ledger that also shows
what was excluded and why, and a self-grade (`SV1`–`SV8`) computed from measured values only.

---

## Status — what is verified, and what is not yet

| Item | State on 2026-12-28 |
|---|---|
| Full pipeline on local fixtures (`MOCK=1`): audit → ledger → Pinecone documents/vectors → Repeat Offender → self-grade → Control Room → forgive → undo | ✅ runs, `bun test`: **112 pass**, typecheck + lint + fmt clean |
| E2E mock · [`scripts/e2e-mock.sh`](scripts/e2e-mock.sh) | ✅ PASS · audit → verify → forgive → undo → forgive, same v2 receipt hash |
| Adapter resilience and status | ✅ Tested locally · retries, partial snapshots, vector fallback, `run.adapters` strip and P5 evidence |
| Docs | [Live verification](docs/live-verification.md) · [90-second demo script](docs/demo-90s-script.md) · [Submission draft](docs/submission-draft.md) |
| Example output committed | ✅ [`examples/mock-run/`](examples/mock-run) — regenerated 2026-12-28: `ledger.json` (forgive → undo → forgive), `public/index.html`, `evidence/`, `logs/otel.jsonl` |
| **Live Sprite run (`krampus-1`) · Sprites connectors · real Pinecone index** | ⚠️ **2026-12-28 17:00–17:14 KST** — `krampus audit` in Sprite `krampus-1` (no MOCK banner): 54 naughty · 58 nice · 125 excluded · 9 repeat offenders · `REPEAT OFFENDER ×4` · `SELF-GRADE 8/8 PASS`. **Quarantined:** the pre-fix adapter had no `visibility=public` filter, so this ledger contained private repositories. The leaking artifacts were withdrawn from this repo; a public-only re-run is pending (see below). |
| Live forgive → undo | ✅ 2026-12-28 — forgive bumped the ledger v1→v2 and moved the receipt hash; `undo forgive` restored v1 with the **identical** receipt hash. Item ids and repo names from that run are withheld while the ledger is quarantined. |
| Nightly Sprites automation | ✅ `krampus-nightly` · cron `59 23 * * *` Asia/Seoul · exec `after: sleep_if_woken` · timeout 600 s · next run `2026-12-28T14:59:00Z` = 23:59 KST |
| Live Control Room (per-service URL) | 🔒 `https://http--krampus-1--default--mg-444.sprites.app` — **authenticated** (`PUT /v1/sprites/krampus-1` `url_settings.auth = "sprite"`, 2026-12-28 18:55 KST). Anonymous `curl` → **HTTP 302** to `https://sprites.dev/auth/sprite`. The page will be made public again only after the public-only re-run. |
| Live evidence bundle | Kept outside the repo (`state/evidence/fly-20261228/` on the operator machine): `ledger-summary.json`, `calls.jsonl`, `raw/`, `verify.txt`, `forgive.txt`, `undo.txt`, `connectors.txt`, `sprite.txt`, `automation.json`, screenshots. Not published while quarantined. |
| Privacy fix (2026-12-28) | C1: `visibility=public` + `private === false` filter in `src/github-live.ts`; `SV1` now measures **anonymous** reachability (`checkPublicLink`: HEAD github.com without auth, login redirect = not public); private-exposing screenshots and demo video removed from the repo (history rewrite needs owner approval). |
| Honesty fix (2026-12-28) | C2: past years (2023–2025) are disclosed as **reconstructed** on P4 and in P7; `same_repo_score` now reads live RRF `_clauses` (normalised ≥ 0.90 of the 2-clause maximum) instead of comparing the 0.0328 RRF score with 0.6; docket label is `FLAGGED IN N YEARS (…)`. |
| Live-only fix (2026-12-28) | `parseSearchMatches` reads top-level fields and `_clauses` from the live Pinecone `2026-10` documents/search response (nested `fields`/`metadata` still supported). +regression test |

Mock runs are labelled everywhere: the fixture run sets `run.sprite = "mock-local"` and the page
shows a `MOCK RUN — LOCAL FIXTURES · NOT A LIVE SPRITE RUN` banner. Live Sprite runs use
`run.sprite = "krampus-1"` and carry no banner. We do not pass fixture results off as live evidence.

---

## How it runs

One run = one `ledger.json` (`krampus.ledger.v3`) + one rendered Control Room page.

```
Sprite (Fly.io Sprites 2, /home/sprite/krampus)
  Sprites automation, 23:59 KST (wakes the sleeping Sprite, sleeps again after)
    │
    ├─ 1. checkpoint          snapshot ledger.json -> checkpoints/cp-<UTC>.json (+ .meta.json)
    ├─ 2. github.audit        GitHub OAuth connector: /user, /user/repos?visibility=public,
    │                         pulls, issues, commits; private !== false entries dropped
    │                         rules N1–N4 (naughty), P1–P4 (nice), X01–X13 (excluded)
    ├─ 3. evidence.verify     anonymous HEAD on every evidence permalink -> evidence_verified.http_status
    ├─ 4. pinecone.indexes    GET /indexes -> POST /indexes (schema: body text+embed, title text)
    ├─ 5. pinecone.upsert     y2023..y2025 reconstructed receipts + y2026 receipts
    ├─ 6. pinecone.search     per naughty item × past namespace: hybrid search -> repeat result
    ├─ 7. grade + render      weights, receipt hash, resurrection/archive plan, SV1–SV8, HTML
    └─ 8. write               ledger.json, public/index.html, evidence/calls.jsonl, logs/otel.jsonl
```

Ledger version and receipt hash behave like a checksum over the verdicts:

- `ledger_version` only increments when the hashed payload actually changed
  (`{ledger_version, items[id,kind,rule_id,repo,title,url,created_at], excluded[id,code]}` — keys sorted,
  no whitespace, SHA-256). Same input → same version → same `receipt.hash` (`SV3`).
- A **forgive** bumps the version and therefore the hash; **undo forgive** restores the checkpoint and
  returns to the identical version and hash.
- `run.call_ids` records which Pinecone calls belong to the current run. `SV6` grades only those;
  earlier calls stay in `pinecone_calls` as **history (not graded)** and fold away in P5.
- `run.repo_scope` records how many public repositories `/user/repos` returned and how many had
  their PRs/issues/commits fetched (cap 40, most recently pushed).

### Data layout

| Path (Sprite `--root`, default `/home/sprite/krampus`) | What |
|---|---|
| `ledger.json` | the ledger — `krampus.ledger.v3`, single source of truth |
| `checkpoints/cp-<UTC>.json` + `.meta.json` | snapshot taken before a run / a forgive (undo-able); an undo record is `cp-<UTC>-undo` |
| `evidence/…-pc-NNN-<step>.json` | one redacted digest per Pinecone gateway call (`raw/` keeps the raw response) |
| `evidence/calls.jsonl` | the same calls, one JSON per line |
| `public/index.html` | the Control Room page (self-contained; evidence digests copied to `public/evidence/`) |
| `logs/otel.jsonl` | OpenTelemetry-shaped structured logs (trace_id, span_id, attributes) |

### Commands

```sh
# run the audit (on a Sprite: writes /home/sprite/krampus/ledger.json)
krampus audit --explain --verify --ledger /home/sprite/krampus/ledger.json

# recompute the 8 self-checks from the saved ledger and evidence
krampus verify --ledger /home/sprite/krampus/ledger.json --evidence /home/sprite/krampus/evidence/

# forgive one item (reversible) and undo it from the checkpoint
krampus forgive <item_id>
krampus undo forgive <checkpoint_id>

# isolated fixture E2E with a fresh temporary root
bun run e2e:mock

# optional live connector overrides (shown with defaults)
export KRAMPUS_HTTP_TIMEOUT_MS=15000 KRAMPUS_RETRY_MAX_ATTEMPTS=3
export KRAMPUS_RETRY_BASE_MS=500 KRAMPUS_RETRY_MAX_MS=4000

# local fixture run (no network, no keys): MOCK=1
MOCK=1 ./krampus audit --explain --verify --root /tmp/krampus-mock
MOCK=1 ./krampus forgive n:mg-mg-mg/krampus:pr:42 --root /tmp/krampus-mock
MOCK=1 ./krampus undo forgive <checkpoint_id> --root /tmp/krampus-mock
```

`./krampus` is the CLI entry (`package.json` `bin`: `krampus`). `MOCK=1` swaps the GitHub connector
for `fixtures/mock-github.json` and the Pinecone gateway for an in-process stand-in
(`src/mock-pinecone.ts`) that speaks the same paths.

---

## Judgment: every candidate gets a verdict

**Naughty (N1–N4)**

| Rule | Predicate | Evidence anchor |
|---|---|---|
| N1 | PR opened in the audit year, still open, `age_days ≥ 7` | PR permalink + age |
| N2 | issue opened in the year, still open, idle `≥ 30` days | issue permalink + idle days |
| N3 | commit in the year whose message has `TODO`/`FIXME`/`HACK`, not generated/vendored | commit permalink + `path:line` |
| N4 | repo not a fork, not archived, last push `≥ 90` days ago | repo permalink + days |

**Nice (P1–P4)**: merged PR, closed issue (authored by you), new repo, repo with ≥ 5 commits.

**Excluded (X01–X13) — exclusion is a verdict too.** Every candidate that is not a receipt stays in
`excluded[]` with a code, a reason and a link: `closed_wontfix`, `closed_duplicate`,
`closed_by_author`, `bot_authored`, `fork_repo`, `archived_repo`, `private_or_forbidden`,
`below_threshold`, `window_outside`, `already_forgiven`, `generated_or_vendored`, `no_permalink`,
`draft_pr`.

**Repeat Offender (`repeat`)**: for each naughty item, one hybrid search per past namespace
(`y2023`, `y2024`, `y2025`), filtered to the same repo. A year is counted when one anchor holds:

- `same_repo_file` — the document's `anchor_path` equals this item's anchor path, or
- `same_repo_keyword` — same `rule_id` and normalized title-token Jaccard ≥ 0.50, or
- `same_repo_score` — same `rule_id` and a top-of-scale score: **normalised RRF ≥ 0.90** of the
  2-clause maximum when `_clauses` is present (`Σ 1/(60+rank)` ÷ `2/61`, rank 1 + rank 1 = 1.00), or
  cosine `_score` ≥ 0.60 for mock / vector-fallback results.

At most one match per year is adopted; `count = 1 (this year) + adopted years`. Every rejected year
is kept in `repeat.considered[]` with `no_match` / `rejected_weak` / `rejected_other_repo` and the
measured numbers — so the page shows **why it is ×3 and not ×4**.

**Past years are reconstructed.** `y2023`–`y2025` are not stored receipts from earlier runs: the
audit re-evaluates today's GitHub snapshot with `asOf = 31 Dec 23:59:59 UTC` of that year. As a
consequence only N4 (dormant repo) can repeat across those years — a repo that was already dormant
on each past 31 December. The page labels every past-year card `reconstructed` and P4 carries the
notice at the top; the docket badge reads `FLAGGED IN N YEARS (2023–2026)`.

**Resurrection / archive plan**: among open naughty items with `badge = true`, pick the highest

```
weight   = priority × [0.4·recency + 0.4·neatness + 0.2·(repeat.count / 4)]
priority = N1 1.00 · N2 0.95 · N3 0.90 · N4 0.55        (actionable rules outrank dormant repos)
recency  = clamp(1 − overdue_days / 365, 0, 1)          overdue = days past the rule's own line
                                                        (N1: age−7 · N2: idle−30 · N3: commit age · N4: push−90)
neatness = N1 0.80 · N2 0.70 · N3 0.55 · N4 0.35        (inverse expected effort)
```

and emit 3 × 30-minute steps plus an issue draft (`created: false`). `overdue_days ≥ 730` (two
years past the line) switches to an **archive plan** (archive the repo, leave a one-line note, cite
the receipts) instead of a revival plan. The formula and its inputs are printed on the page.

**Self-grade (SV1–SV8)** — measured, never stamped:

| id | check | pass rule |
|---|---|---|
| SV1 | anonymous HEAD on each evidence URL (github.com, **without auth**) returns 200/206/301/302 / items | ≥ 0.95 |
| SV2 | rule re-check false positives / naughty items | == 0 |
| SV3 | recomputed receipt hash == `receipt.hash` | true |
| SV4 | exclusions with code + reason + URL / exclusions | all |
| SV5 | badge items backed by a 200 search call whose `top[]` holds the doc `_id` / badge items | all (and ≥ 1) |
| SV6 | **this run's** calls (2xx + evidence file on disk) / this-run calls; audit run needs ≥ 1 upsert and ≥ 1 search, forgive run needs ≥ 1 upsert. Earlier runs are history, not graded | all |
| SV7 | secret-shaped strings in ledger + HTML (`Api-Key`, `Authorization`, `PINECONE_API_KEY`, `conn_…`) — shown as `Secrets found: N` | == 0 |
| SV8 | numeric tokens in verdict + resurrection copy that do not exist in the item's ledger facts | == 0 |

`SELF-GRADE 8/8 PASS` only when all eight pass; otherwise `SELF-GRADE n/8 — FAIL`.

---

## Connectors

Krampus uses **two Sprites connectors** and keeps every credential outside the Sprite.

| Connector | Type | What Krampus calls | Why |
|---|---|---|---|
| **GitHub** | OAuth | `GET /user`, `/user/repos?type=owner&sort=pushed&visibility=public`, `/repos/{o}/{r}/pulls`, `/issues`, `/commits`, commit detail | the public activity that becomes the ledger (private repos filtered twice) |
| **Pinecone** | BYOK (API key stored by the connector) | documents API (2026-10): `GET /indexes`, `POST /indexes`, `POST /indexes/krampus/namespaces/{ns}/documents/upsert`, `POST …/documents/search`; legacy vector fallback `vectors/upsert`, `query` | the year-over-year memory: repeat offenders |

- Gateway URL (discovered, never hard-coded):
  `http://sprite.internal/v1/gateway/<provider>/<connection_id>/<path>` —
  `sprite-env connectors find github` / `sprite-env connectors find pinecone` returns
  `connector.gateway_base_url` when `match == "connected"`.
- **No `Authorization` / `Api-Key` header is ever sent from the Sprite** — the gateway adds the stored
  credential. `X-Pinecone-Api-Version: 2026-10` is sent on every Pinecone call. The connection id is
  masked as `<connection_id>` in every stored or published record (`redactGateway`).
- Access policy is deny-by-default: allow only Name Prefix `krampus-` or Sprite label `krampus`.
- Index `krampus` (documents, AWS us-east-1, Starter plan): fields `body` (string + full-text + embed),
  `title` (string + full-text); metadata `repo`, `year`, `kind`, `rule_id`, `evidence_url`, `status`,
  `forgiven_count`, `anchor_path`, `hash`. Document `_id = sha256(evidence_url)[:16]`, so a forgive
  upserts the same document with `status: "forgiven"` and `forgiven_count + 1`.
- **Fallback**: if the connector blocks the `documents/*` paths (403/404), the client switches to the
  legacy vector API (`/indexes/krampus-vec/vectors/upsert`, `/indexes/krampus-vec/query`) with the same
  metadata filter, records the calls with step `vectors.upsert` / `vectors.query`, and the Control
  Room shows `transport: vector-fallback`. The failed documents calls of this run stay in P5 and
  fail SV6 honestly.
- A model connector (OpenRouter managed or Codex) is optional: today every sentence is rendered from
  templates whose numbers come only from the ledger (SV8). A model may rephrase — never compute.

---

## Reliability — when a connector misbehaves

| Failure kind | Retry? | Behaviour |
|---|---|---|
| `unauthorized` | No | A failed GitHub identity or Pinecone index check stops the audit. Reconnect the affected provider. |
| `forbidden`, `not_found` | No | Blocked GitHub repos become exclusions. Pinecone documents 403/404 switches to `krampus-vec` with deterministic local 512-dimensional embeddings. |
| `rate_limited` | Yes, unless GitHub quota is zero | Honour server delay headers up to the cap. On zero quota GitHub stops and marks remaining selected repos as skipped (429). |
| `server_error`, `timeout`, `network` | Yes | Capped exponential backoff by default. Persistent network failures and timeouts have HTTP status 0. |
| `invalid_response` | Yes for non-JSON 2xx | Inspect the final failure kind and digest. SV6 checks HTTP status and evidence files, so a malformed 2xx can pass that check. |

Retries emit `adapter.retry` events in `logs/otel.jsonl`. See the
[live checklist](docs/live-verification.md) for recovery steps and exact errors.

## Adapter status

The Control Room reads `ledger.run.adapters` into a strip of GitHub and Pinecone chips.
Live chips show transport, state, request, retry and failure counts, plus remaining quota when
available. Hover for the last error. A retry or partial failure means DEGRADED, all requests
failing means FAILED, and a clean run shows OK. P5 lists individual Pinecone calls and digests.
Fixture transports display **MOCK FIXTURE** and **MOCK GATEWAY**.

The [command overrides](#commands) apply to both live adapters. `KRAMPUS_HTTP_TIMEOUT_MS`
defaults to 15000 per attempt (1000–60000). `KRAMPUS_RETRY_MAX_ATTEMPTS` includes the initial
request (default 3, range 1–6). `KRAMPUS_RETRY_BASE_MS` starts at 500 and
`KRAMPUS_RETRY_MAX_MS` caps each wait at 4000 by default.

---

## Control Room (the page)

`public/index.html` is rendered deterministically from `ledger.json` (no `Date.now()` in render, no
external `<script>`, `<link>`, fonts, images or analytics; the fixture page is ≈76 KB). The live
page is larger because P5 keeps the full call history, folded: the latest run is shown by default
and earlier runs sit inside a `<details>` (`HISTORY (not graded)`).

| Panel | Title | Shows |
|---|---|---|
| — | WHAT AM I LOOKING AT · sticky TOC | 3-line summary of the page, then P1–P8 jump links |
| P1 | OFFICIAL COAL RECEIPT | ivory receipt paper, torn edge, `REPEAT OFFENDER ×N` rubber stamp, hash, issued time, counts, top evidence (repo · rule · link), NAUGHTY-O-METER, barcode |
| P2 | SELF-GRADE | SV1–SV8 chips with numerator/denominator, PASS/FAIL text, method + threshold in `<details>` |
| P3 | JUDGMENT LEDGER — every candidate, and why | rule summary chips first (open PRs / stale issues / TODO commits / dormant repos / nice / excluded), scope line (public repos, 40-repo cap), then folded NAUGHTY / NICE / EXCLUDED lists |
| P4 | REPEAT OFFENDER DOCKET | reconstructed-past-years notice, per item `FLAGGED IN N YEARS (…)` with year cards (adopted ✓ / rejected ✗, `reconstructed` tag on past years, doc id, score, anchor, call id, reason) |
| P5 | PINECONE EVIDENCE — every gateway call, captured | latest run by default (graded by SV6); earlier calls in `HISTORY (not graded)` `<details>`; per call: call id, KST time, step, path, HTTP, latency, digests, `raw digest ↗` |
| P6 | NIGHT SHIFT — automation & checkpoints | WOKE time + trigger (`Sprites automation` / `manual test trigger` / `forgive`), run steps, ledger before → after, checkpoint cards (`cp-…` and `cp-…-undo`), NEXT RUN |
| P7 | FORGIVE LOG & RESURRECTION PLAN | forgiveness log (hashes before → after, checkpoint, undo command), resurrection **or archive** plan, cites, issue draft (draft only) |
| P8 | REPRODUCE | the exact commands above + repo link + `Built during Hack-mas 2026 · mg_nomad / Independent` |

Visual language: **"a 1987 department-store Santa terminal that has gone to coal"** — soot black CRT,
phosphor green, ivory receipt paper, ember rubber stamp, brass tinsel, a six-line ASCII Krampus.
Copy is readable first (`--muted #8a8a96` on `--coal #17171E` ≈ 5.2:1, colour is never the only status
signal), the page is responsive at 1280×800 / 390×844 / 360×800, and `prefers-reduced-motion` stops
the ticker and lights.

The [mock Control Room](examples/mock-run/public/index.html) shows the adapter strip from
[`run.adapters`](examples/mock-run/ledger.json), P7’s three-step FORGIVE → CHECKPOINT → UNDO guide,
and the timeline FORGIVEN → UNDONE → FORGIVEN (`fg-001`, `cp-…-undo`, `fg-002`).

## Docs

- [Live verification checklist](docs/live-verification.md)
- [90-second demo script](docs/demo-90s-script.md) — video v2 pending after the public-only re-run
- [Submission copy and checklist](docs/submission-draft.md)
- [Mock screenshots](docs/screenshots/) — captured from `examples/mock-run` (MOCK RUN) at 1440×900 and 390×844 on 2026-12-26, before the 2026-12-28 UX pass.
  - [control-room-1440x900.png](docs/screenshots/control-room-1440x900.png)
  - [control-room-390x844.png](docs/screenshots/control-room-390x844.png)
  - [coal-receipt-1440x900.png](docs/screenshots/coal-receipt-1440x900.png)
  - [forgive-flow-390x844.png](docs/screenshots/forgive-flow-390x844.png)

> The 2026-12-28 live screenshots (12 PNG) and the first 90-second demo video were removed from this
> repository on 2026-12-28 because they showed repository names from the quarantined live ledger.
> They remain in older commits until the owner approves a history rewrite. New live screenshots and
> video v2 will be captured from the public-only re-run.

---

## Built during Hack-mas

> Rule: *"Your project must be built during Hack-mas."* Hack-mas 2026 runs from Saturday, December 26,
> 2026 through Friday, January 1, 2027. This repository was created and every commit was made inside
> that window (all after the 17:00 KST opening).

- Team: **mg_nomad / Independent**
- First commit: `41f447b` at `2026-12-26T17:18:46+09:00` (earliest commit, verified with `git log --format=%cI | tail -1`)
- 2026-12-26 evening — adapter resilience pass (working tree, committed after).
- 2026-12-27 00:27 KST — `96a0c58` resilience & embedding layer, live connector path, Control Room render,
  submission docs (100 tests).
- 2026-12-28 17:00–17:14 KST — **live run**: GitHub OAuth + Pinecone BYOK connectors, Sprite `krampus-1`,
  real Pinecone index `krampus` (managed, aws us-east-1), live audit (`SELF-GRADE 8/8 PASS`), live
  forgive → undo, nightly 23:59 KST automation. Live-only fix: `parseSearchMatches` reads top-level
  fields from the `2026-10` search response.
- 2026-12-28 19:00 KST — **privacy & honesty repair**: Control Room locked (`auth = sprite`), C1 public-only
  filter + anonymous SV1, C2 RRF score anchor + reconstruction disclosure, M1–M6 fixes (SV6 per run,
  archive plans, undo checkpoint id, self-grade refresh on undo, TOC/summary/P5 folding, contrast,
  README). 112 tests.
- Timeline: 12-29..12-30 public-only re-run and new screenshots/video → 12-31/01-01: final submission.

---

## Reproduce

```sh
bun install --frozen-lockfile
bun run typecheck && bun run lint && bun run fmt:check && bun test test

# end-to-end on the committed fixtures (MOCK=1 — no network, no keys)
MOCK=1 ./krampus audit --explain --verify --root /tmp/krampus-mock

# grade a saved ledger again
./krampus verify --ledger examples/mock-run/ledger.json --evidence examples/mock-run/evidence

# forgive / undo on the committed example
MOCK=1 ./krampus forgive n:mg-mg-mg/krampus:pr:42 --root /tmp/krampus-mock
MOCK=1 ./krampus undo forgive <checkpoint_id> --root /tmp/krampus-mock
```

On a Sprite (after the connectors are connected):

```sh
sprite-env connectors find github     # match: connected, connector.gateway_base_url
sprite-env connectors find pinecone   # match: connected, connector.gateway_base_url
./krampus audit --explain --verify --ledger /home/sprite/krampus/ledger.json
```

Requires [Bun](https://bun.sh) 1.4.x. `bun` must be on `PATH` for the `./krampus` shebang.

---

## Repository layout

```
krampus                  CLI entry (bun shebang -> src/cli.ts)
src/
  types.ts               krampus.ledger.v3 types (SSOT for ledger.json)
  schema.ts              zod runtime guard for ledger.json
  canonical.ts           canonical JSON, receipt hash (§3-5), document id, state hash
  rules.ts               N1–N4 · P1–P4 · X01–X13, past-year reconstruction, rule re-check
  repeat.ts              Repeat Offender search request, anchors (RRF-normalised score), considered[]
  resurrection.ts        priority/recency weights, archive vs revive plan, 3 × 30-minute plan + draft
  documents.ts           Pinecone document shape (body, _id, metadata)
  pinecone-api.ts        documents API + legacy vector fallback over a transport, digests, _clauses
  resilience.ts          failure classification, retry policy and adapter status
  embedding.ts           deterministic local hash embeddings for vector fallback
  gateway-transport.ts   Sprites gateway transports + sprite-env connector discovery
  github-live.ts         live GitHub snapshot (public repos only), anonymous link check, TODO anchor
  mock-pinecone.ts       in-process Pinecone stand-in for MOCK=1 (same paths)
  mock-runtime.ts        MOCK=1 runtime wiring (fixtures + mock Pinecone + mock link check)
  recorder.ts            per-call evidence files, redaction, calls.jsonl
  logger.ts              OpenTelemetry-shaped JSONL logging
  self-grade.ts          SV1–SV8, runCalls() / historyCalls()
  render.ts              ledger.json -> Control Room HTML (8 panels, sticky TOC, inline CSS)
  forgive.ts             forgive (checkpoint -> mark -> Pinecone upsert) and undo forgive
  audit.ts               the run orchestration
  store.ts               data directory layout, ledger/checkpoint IO
  time.ts                KST formatting, next 23:59 KST, run ids
  text.ts                tokens, Jaccard, numeric-token extraction
  cli.ts                 audit / verify / forgive / undo forgive / render
fixtures/mock-github.json  fictional 2023–2026 GitHub snapshot used by MOCK=1 and the tests
examples/mock-run/         committed MOCK RUN output (ledger, page, evidence, otel log)
scripts/e2e-mock.sh        isolated audit, verify, forgive, undo and re-forgive
docs/                      live verification, demo script, submission draft, mock screenshots
test/                      112 tests (bun:test) including rules, repeat, resurrection, self-grade,
                           forgive, audit, gateway, resilience, adapters, render
```

---

## License

[MIT](LICENSE) © 2026 Mingyun Chae (mg_nomad / Independent)
