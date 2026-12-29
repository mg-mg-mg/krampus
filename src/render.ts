// Deterministic Control Room renderer: ledger.json -> one self-contained HTML page.
// 8 panels (P1..P8) per docs/control-room-spec.md §2 + the Ugliest Sweater visual tokens:
// soot CRT, phosphor, ivory receipt paper, ember rubber stamp, brass tinsel. No external requests.

import type { ExcludedCandidate, Ledger, LedgerItem, PineconeCall, RepeatMatch, RuleId } from "./types.ts";
import { RULE_LABEL } from "./rules.ts";
import { buildSearchRequest } from "./repeat.ts";
import { historyCalls, runCalls } from "./self-grade.ts";
import { kstDate, kstStamp, kstTime } from "./time.ts";

export { kstDate, kstStamp, kstTime } from "./time.ts";

const REPO_URL = "https://github.com/mg-mg-mg/krampus";
const SPRITE_LEDGER = "/home/sprite/krampus/ledger.json";
const SPRITE_EVIDENCE = "/home/sprite/krampus/evidence/";
/** Self-contained coal-lump favicon (no network request; stops the /favicon.ico 404). */
const ICON_HREF =
  "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2016%2016'%3E%3Crect%20width='16'%20height='16'%20rx='3'%20fill='%2317171E'/%3E%3Ccircle%20cx='8'%20cy='8.5'%20r='4.5'%20fill='%23101016'%20stroke='%23FF3B30'%20stroke-width='1.5'/%3E%3C/svg%3E";

export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shortHash(hash: string): string {
  const hex = hash.replace(/^sha256:/, "");
  if (hex.length <= 16) return hex;
  return `${hex.slice(0, 12)}…${hex.slice(-4)}`;
}

function githubLink(url: string, label: string, ariaLabel?: string): string {
  const safeLabel = esc(label);
  if (!url.startsWith("https://github.com/")) {
    return `<span class="nolink">${safeLabel}</span>`;
  }
  const aria = ariaLabel === undefined ? "" : ` aria-label="${esc(ariaLabel)}"`;
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer"${aria}>${safeLabel}</a>`;
}

function itemRef(item: LedgerItem): string {
  const parts = item.id.split(":");
  const type = parts[2] ?? "";
  const ref = parts[3] ?? "";
  switch (type) {
    case "pr":
      return `PR #${ref}`;
    case "issue":
      return `issue #${ref}`;
    case "commit":
      return `commit ${ref}`;
    default:
      return "repo";
  }
}

function itemLinkLabel(item: LedgerItem): string {
  return `[${itemRef(item)} ↗]`;
}

function excludedRef(entry: ExcludedCandidate): string {
  const parts = entry.id.split(":");
  const type = parts[2] ?? "";
  const ref = parts[3] ?? "";
  switch (type) {
    case "pr":
      return `PR #${ref}`;
    case "issue":
      return `issue #${ref}`;
    case "commit":
      return `commit ${ref.slice(0, 7)}`;
    default:
      return "repo";
  }
}

function itemSortForLedger(left: LedgerItem, right: LedgerItem): number {
  if (right.repeat.count !== left.repeat.count) return right.repeat.count - left.repeat.count;
  if (right.weight !== left.weight) return right.weight - left.weight;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function isMock(ledger: Ledger): boolean {
  return ledger.run.sprite === "mock-local";
}

/** [2023, 2024, 2025, 2026] -> "2023–2026"; gaps are kept: [2023, 2025] -> "2023, 2025". */
function yearsRange(years: number[]): string {
  const sorted = [...new Set(years)].sort((left, right) => left - right);
  if (sorted.length === 0) return "—";
  const parts: string[] = [];
  let start = sorted[0] ?? 0;
  let previous = start;
  for (const year of sorted.slice(1)) {
    if (year === previous + 1) {
      previous = year;
      continue;
    }
    parts.push(start === previous ? String(start) : `${start}–${previous}`);
    start = year;
    previous = year;
  }
  parts.push(start === previous ? String(start) : `${start}–${previous}`);
  return parts.join(", ");
}

/** The CSS: Ugliest Sweater palette (docs/ugliest-sweater-visual-guide.md) — values used verbatim. */
const CSS = `
:root{--soot:#0B0B0F;--coal:#17171E;--phosphor:#39FF7A;--ivory:#F4ECD8;--ink:#1B1A17;--ember:#FF3B30;--brass:#FFC53D;--frost:#7FE3FF;--muted:#8a8a96;--line:#2a2a33;--font-mono:ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,"Liberation Mono","Courier New",monospace}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--soot);color:var(--ivory);font-family:var(--font-mono);font-size:15px;line-height:1.55;font-variant-numeric:tabular-nums}
a{color:var(--frost);text-decoration:underline;overflow-wrap:anywhere}
a:focus-visible{outline:3px solid var(--phosphor);outline-offset:2px}
.wrap{max-width:1280px;margin:0 auto;padding:0 16px}
.ticker{overflow:hidden;white-space:nowrap;border-bottom:1px solid var(--line);background:#101016;color:var(--brass);font-size:12px;letter-spacing:.08em;text-transform:uppercase;padding:4px 0}
.ticker span{display:inline-block;padding-left:100%;animation:marquee 40s linear infinite}
.ticker:hover span{animation-play-state:paused}
@keyframes marquee{from{transform:translateX(0)}to{transform:translateX(-100%)}}
.lights{display:flex;gap:10px;justify-content:center;padding:10px 0 2px}
.bulb{width:12px;height:12px;border-radius:50%;display:inline-block;animation:blink 1.6s steps(2) infinite}
.bulb:nth-child(4n+1){background:var(--ember)}
.bulb:nth-child(4n+2){background:var(--brass);animation-delay:.2s}
.bulb:nth-child(4n+3){background:var(--phosphor);animation-delay:.4s}
.bulb:nth-child(4n+4){background:var(--frost);animation-delay:.6s}
@keyframes blink{0%{opacity:1}100%{opacity:.35}}
header.head{display:flex;gap:18px;align-items:flex-start;padding:10px 0 4px}
.ascii{color:var(--phosphor);font-size:13px;line-height:1.15;margin:0;flex:0 0 auto}
.head h1{font-size:clamp(18px,3.4vw,28px);letter-spacing:.1em;text-transform:uppercase;margin:0 0 4px;line-height:1.2}
.head .sub{overflow-wrap:anywhere;color:var(--ivory);font-size:13px;margin:2px 0}
.head .sub b{color:var(--brass)}
.mockbar{background:var(--ember);color:var(--soot);font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:8px 14px;margin:10px 0;border:3px double var(--soot);text-align:center}
.tinsel{height:4px;background:repeating-linear-gradient(90deg,var(--brass) 0 8px,var(--ember) 8px 16px,var(--phosphor) 16px 24px);margin:6px 0}
.adstrip{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;font-size:12px}
.adchip{flex:1 1 320px;background:var(--coal);padding:5px 10px;border-left:3px solid;overflow-wrap:anywhere}
.adchip.ok,.fgrow b{color:var(--phosphor)}
.adchip.degraded,.fgrow.undone b{color:var(--brass)}
.adchip.failed{color:var(--ember)}
.adchip.mock{border-left-style:dashed}
.adchip span{display:block;color:var(--ivory)}
.panel{overflow-wrap:anywhere;position:relative;background:var(--coal);border:1px solid var(--line);border-radius:4px;padding:16px;margin:14px 0;break-inside:avoid}
.panel.scan::before{content:"";position:absolute;inset:0;border-radius:4px;background:repeating-linear-gradient(rgba(0,0,0,.16) 0 1px,transparent 1px 3px);opacity:.08;pointer-events:none}
.panel h2{font-size:15px;letter-spacing:.08em;text-transform:uppercase;margin:0 0 10px;font-weight:700;color:var(--ivory)}
.panel h2 .pno{color:var(--phosphor);margin-right:8px}
.panel h3{font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:16px 0 6px;color:var(--brass)}
.receipt{background:var(--ivory);color:var(--ink);border-color:var(--ink)}
.receipt::after{content:"";position:absolute;left:2px;right:2px;bottom:-7px;height:7px;background:linear-gradient(to bottom right,var(--ivory) 50%,transparent 50%),linear-gradient(to bottom left,var(--ivory) 50%,transparent 50%);background-size:12px 7px}
.receipt a{color:var(--ink)}
.receipt .age{color:var(--ink)}
.receipt h2{color:var(--ink)}
.receipt h2 .pno{color:var(--ink);background:var(--ember);padding:0 6px}
.receipt-head{display:flex;flex-wrap:wrap;gap:14px;justify-content:space-between;align-items:flex-start}
.receipt-title{font-size:clamp(20px,4.2vw,30px);font-weight:800;letter-spacing:.1em;text-transform:uppercase}
.kv{margin:2px 0;font-size:14px}
.stampwrap{display:flex;flex-direction:column;align-items:flex-end;padding-top:14px;font-size:12px}
.stampwrap .stamp{box-shadow:2px 3px 0 #1b1a1733;margin-bottom:8px}
.stampwrap .kv{margin-top:10px}
.receipt .forgiven{display:inline-block;font-weight:700}
.stamp{display:inline-block;background:var(--ember);color:var(--soot);border:3px double var(--soot);padding:6px 14px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;transform:rotate(-4deg);font-size:clamp(18px,4.2vw,30px);line-height:1.1}
.stamp.sm{margin:10px 0;font-size:clamp(14px,2.6vw,20px);padding:4px 10px}
.stamp.fail{background:var(--soot);color:var(--ember);border-color:var(--ember)}
.perf{border-top:2px dashed rgba(27,26,23,.45);margin:12px 0}
.meter-row{display:flex;align-items:center;gap:10px;font-size:13px}
.meter{flex:1 1 120px;height:14px;border:1px solid var(--ink);min-width:80px}
.meter i{display:block;height:100%;background:var(--ember)}
.barcode{height:28px;margin-top:10px;opacity:.85;background:repeating-linear-gradient(90deg,var(--ink) 0 2px,transparent 2px 4px,var(--ink) 4px 5px,transparent 5px 9px,var(--ink) 9px 12px,transparent 12px 14px)}
.micro{font-size:11px;letter-spacing:.06em;text-transform:uppercase;margin-top:6px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{border:1px solid var(--line);background:#101016;padding:5px 9px;font-size:13px}
.chip.pass{border-color:var(--phosphor);color:var(--phosphor)}
.chip.fail{border-color:var(--ember);color:var(--ember)}
.headline{font-size:17px;font-weight:700;letter-spacing:.06em;margin:0 0 8px}
.headline.pass{color:var(--phosphor)}
.headline.fail{color:var(--ember)}
.p2top{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px}
details{margin-top:4px}
details summary{cursor:pointer;color:var(--frost);text-decoration:underline;padding:2px 0}
details summary:focus-visible{outline:3px solid var(--phosphor);outline-offset:2px}
pre{background:#000;color:var(--ivory);padding:10px;overflow-x:auto;font-size:12.5px;white-space:pre-wrap;word-break:break-word;margin:6px 0}
.row{border-top:1px solid #24242c;padding:10px 0}
.row:first-child{border-top:0}
.rowline{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}
.rchip{color:var(--phosphor);font-size:12.5px;border:1px solid var(--phosphor);padding:1px 6px;white-space:nowrap}
.xchip{color:var(--ember);font-size:12.5px;border:1px solid var(--ember);padding:1px 6px;white-space:nowrap}
.title{font-weight:700;color:var(--ivory)}
.repo{color:var(--brass)}
.age{color:var(--ivory)}
.verdict{margin:4px 0 0;font-size:14px}
.reason{margin:4px 0 0;font-size:14px}
.row.excluded{border-left:3px dashed var(--muted);padding-left:10px}
.row.nice .rchip{color:var(--brass);border-color:var(--brass)}
.docket{border-top:1px solid #24242c;padding:12px 0}
.docket:first-child{border-top:0}
.dhead{font-size:15px;font-weight:700;margin-bottom:8px}
.xbadge{display:inline-block;background:var(--ember);color:var(--soot);font-weight:800;padding:1px 8px;margin-right:8px;letter-spacing:.06em}
.years{display:flex;flex-wrap:wrap;gap:8px}
.ycard{flex:1 1 220px;border:1px dashed var(--line);background:#101016;padding:8px 10px;font-size:13px;min-width:0}
.ycard.adopted{border-style:solid;border-color:var(--phosphor)}
.ycard.rejected{color:var(--muted)}
.ycard .yname{font-weight:700}
.ycard.adopted .yname{color:var(--phosphor)}
.ycard .ymeta{overflow-wrap:anywhere}
.legend{font-size:12px;color:var(--muted);margin-top:6px}
.banner{border-left:3px solid var(--frost);background:#101016;padding:6px 10px;margin:0 0 8px;font-size:13px;color:var(--frost);overflow-wrap:anywhere}
.banner.mock{border-color:var(--ember);color:var(--ember)}
.banner.warn{border-color:var(--ember);color:var(--ember)}
.call{border-top:1px solid #24242c;padding:8px 0;display:grid;grid-template-columns:78px minmax(0,1fr);gap:2px 10px;font-size:13px}
.call .cid{color:var(--brass);font-weight:700}
.call .step{color:var(--phosphor)}
.call .http.ok{color:var(--phosphor)}
.call .http.fail{color:var(--ember);font-weight:700}
.call .path{overflow-wrap:anywhere;color:var(--ivory)}
.call .dig{color:var(--ivory);overflow-wrap:anywhere}
.prompt{color:var(--phosphor);font-size:14px;margin:2px 0}
.prompt .ms{color:var(--ivory)}
.woke{font-size:clamp(18px,3.6vw,26px);font-weight:800;letter-spacing:.06em;margin:0 0 6px}
.runmeta{font-size:13px;margin:2px 0 8px}
.ckpt{border:1px dashed var(--line);padding:8px 10px;margin:8px 0;font-size:13px;background:#101016;overflow-wrap:anywhere}
.ckpt .cid{color:var(--brass);font-weight:700}
.fgrow{border-top:1px solid #24242c;padding:8px 0;font-size:13.5px;overflow-wrap:anywhere}
.flow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:26px;font-size:13px}
.flow>div{position:relative;padding:10px;background:#101016;border-top:2px solid var(--brass)}
.flow b{color:var(--brass)}
.flow code,.fgrow code{color:var(--frost)}
.flow code{display:block;margin:4px 0;overflow-wrap:anywhere}
.flow>div+div::before{content:"→";position:absolute;left:-20px;top:40%;font-size:20px;color:var(--brass)}
#p7 .legend{color:#b9b9c3}
.plan{border:1px solid var(--brass);border-radius:6px;padding:14px;margin:12px 0;background:#101016}
.plan h3{margin-top:0;color:var(--brass)}
.plan .step{border-top:1px dashed var(--line);padding:6px 0}
.plan .step b{color:var(--phosphor)}
.cmd{overflow-wrap:anywhere;background:#000;color:var(--ivory);padding:10px;font-size:12.5px;white-space:pre-wrap;word-break:break-word;margin:6px 0}
.p8links{display:flex;flex-wrap:wrap;gap:12px;font-size:13px}
.look{border-left:3px solid var(--brass);background:#101016;padding:8px 12px;margin:10px 0 0;font-size:13px}
.look h2{font-size:12px;letter-spacing:.1em;text-transform:uppercase;margin:0 0 4px;color:var(--brass)}
.look ol{margin:0;padding-left:20px}
.look li{margin:2px 0}
.toc{position:sticky;top:0;z-index:9;display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;background:var(--soot);border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:6px 4px;margin:8px 0 0;font-size:12px}
.toc a{color:var(--ivory);text-decoration:none;border:1px solid var(--line);border-radius:3px;padding:2px 7px;background:#101016}
.toc a:hover,.toc a:focus-visible{border-color:var(--phosphor);color:var(--phosphor)}
.topev{margin:2px 0}
.p3sum{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 10px}
.sumchip{border:1px solid var(--line);background:#101016;padding:4px 9px;font-size:12.5px}
.sumchip b{color:var(--brass)}
details.p3sec{margin-top:8px}
details.p3sec>summary{font-weight:700;font-size:14px}
.recon{border-left:3px solid var(--brass);background:#101016;padding:6px 10px;margin:0 0 8px;font-size:13px;color:var(--ivory);overflow-wrap:anywhere}
.runhead{font-size:13.5px;margin:10px 0 2px}
details.p5hist{margin-top:12px}
details.p5hist>summary{font-weight:700}
.foot{margin:18px 0 0;padding:14px 0 30px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}
@media (max-width:760px){
  .wrap{padding:0 10px}
  body{font-size:14px}
  .ascii{display:none}
  .panel{padding:12px}
  .mockbar{font-size:11px;letter-spacing:.02em;padding:6px}
  .receipt{padding:14px}
  .receipt-head{flex-direction:column;gap:4px}
  .receipt-head>div{max-width:100%}
  .stampwrap{align-items:flex-start}
  .stampwrap .stamp{font-size:clamp(16px,4.8vw,24px)}
  .flow{grid-template-columns:1fr}
  .flow>div+div::before{content:"↓";left:50%;top:-31px}
  .call{grid-template-columns:1fr}
  .ycard{flex-basis:100%}
}
@media (prefers-reduced-motion: reduce){
  .ticker span,.bulb{animation:none !important}
  .ticker span{padding-left:0}
  .ticker{white-space:normal}
}
@media print{
  .ticker,.lights{display:none}
  .panel{break-inside:avoid}
  body{background:#fff;color:#000}
}
`;

const ASCII_KRAMPUS = [
  "  /\\        /\\",
  "  \\ \\______/ /",
  "   \\  o  o  /",
  "   _\\  ▼  /_",
  "  /  \\___/  \\",
].join("\n");

function mockBar(): string {
  return `<p class="mockbar" role="status">MOCK RUN — LOCAL FIXTURES · NOT A LIVE SPRITE RUN · no network calls were made</p>`;
}

function renderAdapters({ run }: Ledger): string {
  if (!run.adapters?.length) return "";
  const chips = run.adapters.map(({ provider, state, transport, note, last_error, rate_limit_remaining }) => {
    const mock = transport === "mock-fixture" || transport === "mock-gateway";
    const label = mock ? transport.replace("-", " ").toUpperCase() : `${state.toUpperCase()} · ${transport}`;
    const limit = rate_limit_remaining === null ? "" : ` · rate limit ${rate_limit_remaining.toLocaleString("en-US")}`;
    const title = last_error ? ` title="${esc(note)} · last: ${esc(last_error)}"` : "";
    return `<div class="adchip ${state}${mock ? " mock" : ""}"${title}><b>${provider.toUpperCase()} · ${esc(label)}</b><span>${esc(note)}${limit}</span></div>`;
  });
  return `<div class="adstrip" role="status" aria-label="Connector adapter status">${chips.join("")}</div>`;
}

function renderReceipt(ledger: Ledger): string {
  const { receipt } = ledger;
  const badge = receipt.repeat_badge;
  const badgeItem = badge === null ? undefined : ledger.items.find((item) => item.id === badge.item_id);
  const badgeRepo =
    badgeItem === undefined || badge === null ? "" : (badgeItem.repo ?? badge.item_id.split(":")[1] ?? "");
  const badgeSince = badgeItem === undefined ? null : (badgeItem.repeat.years.at(0) ?? null);
  const matches = badgeItem?.repeat.matches ?? [];
  const namespaces = [...new Set(matches.map((match) => match.namespace))].sort().join(" + ");
  const calls = [...new Set(matches.map((match) => match.call_id))].join(", ");
  const candidates = receipt.counts.naughty + receipt.counts.nice + receipt.counts.excluded;
  const meterPct = candidates === 0 ? 0 : Math.min(100, Math.round((receipt.counts.naughty / candidates) * 100));

  const topLinks = receipt.top_evidence
    .map((id) => {
      const item = ledger.items.find((candidate) => candidate.id === id);
      if (item === undefined) return `<div class="topev"><span>[${esc(id)}]</span></div>`;
      const label = `${item.repo} — ${RULE_LABEL[item.rule_id]}`;
      return `<div class="topev">${githubLink(item.evidence.url, label, `evidence for ${itemRef(item)}`)} <span class="age">${esc(itemRef(item))} · ${esc(item.title)}</span></div>`;
    })
    .join("");

  return `<section class="panel receipt" id="p1" aria-labelledby="p1-title">
  <h2 id="p1-title"><span class="pno">P1</span> OFFICIAL COAL RECEIPT</h2>
  <div class="receipt-head">
    <div>
      <div class="receipt-title">OFFICIAL COAL RECEIPT</div>
      <div class="kv">SHA-256 ${esc(shortHash(receipt.hash))}</div>
      <div class="kv">ISSUED ${esc(kstStamp(receipt.issued_at))} <span data-utc="${esc(receipt.issued_at)}"></span></div>
      <div class="kv">${receipt.counts.naughty} NAUGHTY · ${receipt.counts.nice} NICE · ${receipt.counts.excluded} EXCLUDED · <span class="forgiven">${receipt.counts.forgiven} FORGIVEN${receipt.counts.forgiven > 0 ? " · REVERSIBLE" : ""}</span></div>
      <div class="kv">${esc(receipt.id)}</div>
    </div>
    <div class="stampwrap">
      ${
        badge === null
          ? `<div class="kv">NO REPEAT OFFENDER YET</div>`
          : `<div class="stamp" data-count="${badge.count}" data-item="${esc(badge.item_id)}">REPEAT OFFENDER ×${badge.count}</div>
      <div class="kv">${esc(badgeRepo)} — since ${badgeSince === null ? "—" : badgeSince}</div>
      <div>Pinecone hybrid search · ${esc(namespaces)} · call ${esc(calls)}</div>`
      }
    </div>
  </div>
  <div class="perf"></div>
  <div class="kv"><b>TOP EVIDENCE</b></div>
  ${topLinks}
  <div class="meter-row"><span>NAUGHTY-O-METER</span><span class="meter" role="img" aria-label="${receipt.counts.naughty} naughty of ${candidates} candidates"><i style="width:${meterPct}%"></i></span><span>${receipt.counts.naughty}/${candidates}</span></div>
  <div class="barcode"></div>
  <div class="micro">NO REFUNDS · NO EXCUSES · ISSUED ${esc(kstStamp(receipt.issued_at))} · ${esc(receipt.id)}${receipt.counts.forgiven > 0 ? ` · FORGIVEN ${receipt.counts.forgiven} (REVERSIBLE)` : ""}</div>
</section>`;
}

function renderSelfGrade(ledger: Ledger): string {
  const sv = ledger.self_verification;
  const pass = sv.passed === sv.total;
  const chips = sv.checks
    .map((check) => {
      const mark = check.passed ? "✓" : "✗";
      const state = check.passed ? "pass" : "fail";
      const ratio =
        check.numerator !== undefined && check.denominator !== undefined
          ? ` ${check.numerator}/${check.denominator}`
          : "";
      const titleAttr = `${check.id} ${check.name} — ${check.detail}`;
      return `<span class="chip ${state}" title="${esc(titleAttr)}">[${mark} ${check.id} ${esc(checkShortName(check.id))}${esc(ratio)}] ${check.passed ? "PASS" : "FAIL"}</span>`;
    })
    .join("");
  const detailRows = sv.checks
    .map(
      (check) =>
        `<li><b>${check.id} ${esc(check.name)}</b> — ${check.passed ? "PASS" : "FAIL"} · ${esc(check.detail)}<br>method: ${esc(check.method)} · threshold: ${esc(check.threshold)}</li>`,
    )
    .join("");
  return `<section class="panel" id="p2" aria-labelledby="p2-title">
  <h2 id="p2-title"><span class="pno">P2</span> SELF-GRADE</h2>
  <div class="p2top">
    <p class="headline ${pass ? "pass" : "fail"}">${esc(sv.headline)}</p>
    ${pass ? `<span class="stamp sm">${sv.passed}/${sv.total} PASS</span>` : `<span class="stamp sm fail">${sv.passed}/${sv.total} — FAIL</span>`}
  </div>
  <div class="chips">${chips}</div>
  <details><summary>How each check is measured</summary><ul>${detailRows}</ul></details>
  <p class="legend">computed_at ${sv.computed_at.length === 0 ? "pending" : esc(kstStamp(sv.computed_at))} · every number is measured, none is typed by hand</p>
</section>`;
}

function checkShortName(id: string): string {
  switch (id) {
    case "SV1":
      return "Evidence links";
    case "SV2":
      return "False positives";
    case "SV3":
      return "Hash reproducible";
    case "SV4":
      return "Exclusions reasoned";
    case "SV5":
      return "Repeat backed";
    case "SV6":
      return "Calls captured";
    case "SV7":
      return "Secrets";
    case "SV8":
      return "Copy vs ledger";
    default:
      return id;
  }
}

function renderItemRow(item: LedgerItem): string {
  const ruleLabel = RULE_LABEL[item.rule_id];
  const checkJson = JSON.stringify(item.rule_check, null, 2);
  const anchor =
    item.evidence.anchor === null
      ? ""
      : ` <span class="age">${esc(item.evidence.anchor.path)}:${item.evidence.anchor.line}</span>`;
  return `<div class="row ${item.kind === "nice" ? "nice" : ""}" data-item="${esc(item.id)}" data-kind="${item.kind}" data-rule="${item.rule_id}">
    <div class="rowline"><span class="rchip">${esc(ruleLabel)}</span><span class="title">${esc(item.title)}</span><span class="repo">${esc(item.repo)}</span>${anchor}<span class="age">${item.evidence.age_days}d</span>${githubLink(item.evidence.url, itemLinkLabel(item), `evidence for ${itemRef(item)}`)}</div>
    <p class="verdict">${esc(item.verdict_reason)}</p>
    <details><summary>Why this verdict?</summary><pre>${esc(checkJson)}</pre></details>
  </div>`;
}

function renderExcludedRow(entry: ExcludedCandidate): string {
  const detail = JSON.stringify(
    { rule_id: entry.rule_id, code: entry.code, decided_at: entry.decided_at, source: entry.source },
    null,
    2,
  );
  return `<div class="row excluded" data-excluded="${esc(entry.id)}" data-code="${esc(entry.code)}">
    <div class="rowline"><span class="xchip">${esc(entry.rule_id)} ${esc(entry.code)}</span><span class="title">${esc(entry.source.title || excludedRef(entry))}</span><span class="repo">${esc(entry.source.repo)}</span>${githubLink(entry.source.url, `[${excludedRef(entry)} ↗]`)}</div>
    <p class="reason">${esc(entry.reason)}</p>
    <details><summary>Why excluded?</summary><pre>${esc(detail)}</pre></details>
  </div>`;
}

function ruleSummaryChip(label: string, count: number): string {
  return `<span class="sumchip"><b>${count}</b> ${esc(label)}</span>`;
}

function ruleCount(items: LedgerItem[], ruleId: RuleId): number {
  return items.filter((item) => item.kind === "naughty" && item.status === "open" && item.rule_id === ruleId).length;
}

function renderLedgerPanel(ledger: Ledger): string {
  const naughty = ledger.items
    .filter((item) => item.kind === "naughty" && item.status === "open")
    .sort(itemSortForLedger);
  const nice = ledger.items.filter((item) => item.kind === "nice").sort((a, b) => (a.id < b.id ? -1 : 1));
  const forgivenCount = ledger.items.filter((item) => item.status === "forgiven").length;
  const summary = [
    ruleSummaryChip("open PRs (N1)", ruleCount(ledger.items, "N1")),
    ruleSummaryChip("stale issues (N2)", ruleCount(ledger.items, "N2")),
    ruleSummaryChip("TODO commits (N3)", ruleCount(ledger.items, "N3")),
    ruleSummaryChip("dormant repos (N4)", ruleCount(ledger.items, "N4")),
    ruleSummaryChip("nice (kept promises)", nice.length),
    ruleSummaryChip("excluded (with reason)", ledger.excluded.length),
  ].join("");
  const scope = ledger.run.repo_scope;
  const scopeLine =
    scope === undefined
      ? "Scope: up to 40 most-recently-pushed public repositories (cap 40). Private repositories are excluded at the source (visibility=public + repo.private === false)."
      : `Scope: ${scope.returned} public repositories returned; PRs, issues and commits fetched for the ${scope.audited} most recently pushed (cap ${scope.cap}). Private repositories are excluded at the source (visibility=public + repo.private === false).`;
  return `<section class="panel scan" id="p3" aria-labelledby="p3-title">
  <h2 id="p3-title"><span class="pno">P3</span> JUDGMENT LEDGER — every candidate, and why</h2>
  <div class="p3sum">${summary}</div>
  <p class="legend">${esc(scopeLine)}</p>
  <details class="p3sec"><summary>NAUGHTY (${naughty.length}) — open receipts</summary>
  ${naughty.length === 0 ? `<p class="legend">No open naughty items.</p>` : naughty.map(renderItemRow).join("\n")}
  </details>
  <details class="p3sec"><summary>NICE (${nice.length}) — kept promises</summary>
  ${nice.length === 0 ? `<p class="legend">No nice items.</p>` : nice.map(renderItemRow).join("\n")}
  </details>
  <details class="p3sec"><summary>EXCLUDED — NOT A BROKEN PROMISE (${ledger.excluded.length})</summary>
  ${ledger.excluded.length === 0 ? `<p class="legend">No exclusions recorded.</p>` : ledger.excluded.map(renderExcludedRow).join("\n")}
  </details>
  <p class="legend">Forgiven items stay in the ledger (${forgivenCount} forgiven) and are listed as excluded X10 already_forgiven.</p>
</section>`;
}

function renderYearCards(item: LedgerItem, auditYear: number): string {
  const years: number[] = [];
  for (const match of item.repeat.matches) years.push(Number(match.namespace.slice(1)));
  for (const considered of item.repeat.considered) years.push(Number(considered.namespace.slice(1)));
  if (item.repeat.years.includes(auditYear)) years.push(auditYear);
  const unique = [...new Set(years)].sort((a, b) => a - b);
  const cards: string[] = [];
  for (const year of unique) {
    const namespace = `y${year}`;
    const match: RepeatMatch | undefined = item.repeat.matches.find((entry) => entry.namespace === namespace);
    if (match !== undefined) {
      const past = year !== auditYear;
      cards.push(`<div class="ycard adopted" data-year="${year}" data-state="adopted"${past ? ` data-reconstructed="true"` : ""}>
        <div class="yname">${esc(namespace)} ✓ ${esc(match.anchor)}${past ? " · reconstructed" : ""}</div>
        <div class="ymeta">doc ${esc(match.doc_id)} · "${esc(match.title)}"</div>
        <div class="ymeta">score ${match.score} · call ${esc(match.call_id)} · ${githubLink(match.evidence_url, "[evidence ↗]")}</div>
      </div>`);
      continue;
    }
    const considered = item.repeat.considered.find((entry) => entry.namespace === namespace);
    if (considered !== undefined) {
      cards.push(`<div class="ycard rejected" data-year="${year}" data-state="rejected"${year !== auditYear ? ` data-reconstructed="true"` : ""}>
        <div class="yname">${esc(namespace)} ✗ ${esc(considered.outcome)}${year !== auditYear ? " · reconstructed" : ""}</div>
        <div class="ymeta">${esc(considered.reason)}</div>
      </div>`);
      continue;
    }
    if (year === auditYear) {
      cards.push(`<div class="ycard adopted" data-year="${year}" data-state="current">
        <div class="yname">${esc(namespace)} ✓ this receipt (current year)</div>
        <div class="ymeta">${esc(itemRef(item))} — the promise counted here</div>
      </div>`);
    }
  }
  return cards.join("\n");
}

function renderDocket(ledger: Ledger, auditYear: number): string {
  const naughty = ledger.items.filter((item) => item.kind === "naughty").sort(itemSortForLedger);
  if (naughty.length === 0) {
    return `<section class="panel" id="p4" aria-labelledby="p4-title"><h2 id="p4-title"><span class="pno">P4</span> REPEAT OFFENDER DOCKET</h2><p class="legend">No naughty items to compare against past years.</p></section>`;
  }
  const dockets = naughty
    .map(
      (item) => `<div class="docket" data-item="${esc(item.id)}" data-count="${item.repeat.count}">
    <div class="dhead"><span class="xbadge">FLAGGED IN ${item.repeat.count} YEAR${item.repeat.count === 1 ? "" : "S"} (${esc(yearsRange(item.repeat.years))})</span>${esc(item.repo)} · "${esc(item.title)}" · ${esc(itemRef(item))}</div>
    <div class="years">${renderYearCards(item, auditYear)}</div>
  </div>`,
    )
    .join("\n");
  return `<section class="panel" id="p4" aria-labelledby="p4-title">
  <h2 id="p4-title"><span class="pno">P4</span> REPEAT OFFENDER DOCKET</h2>
  <p class="recon"><b>RECONSTRUCTED PAST YEARS.</b> 2023–2025 receipts are rebuilt from today's GitHub snapshot as of 31 December of each year — they are not stored receipts from earlier runs. Only <b>N4 (dormant repo)</b> repeats this way: a repository already dormant on each past 31 December.</p>
  ${dockets}
  <p class="legend">Same repo + same rule + anchor = counted. No anchor = not counted. Past-year cards are reconstructed (as of 31 Dec of that year), not stored runs. CONSIDERED, NOT COUNTED is shown for every rejected year.</p>
</section>`;
}

function requestSummary(call: PineconeCall): string {
  const digest = call.request_digest;
  const parts: string[] = [];
  if (digest.namespace !== undefined) parts.push(`ns ${digest.namespace}`);
  if (digest.documents !== undefined) parts.push(`${digest.documents} docs`);
  if (digest.query !== undefined) parts.push(`q "${digest.query}"`);
  if (digest.score_by !== undefined) parts.push(digest.score_by.join("+"));
  if (digest.fusion !== undefined) parts.push(digest.fusion.toUpperCase());
  if (digest.top_k !== undefined) parts.push(`top_k ${digest.top_k}`);
  if (digest.filter !== undefined) {
    const repo = (digest.filter as { repo?: { $eq?: string } }).repo?.$eq;
    parts.push(repo === undefined ? `filter ${JSON.stringify(digest.filter)}` : `filter repo=${repo}`);
  }
  return parts.length === 0 ? "—" : parts.join(" · ");
}

function responseSummary(call: PineconeCall): string {
  const digest = call.response_digest;
  const parts: string[] = [];
  if (digest.upserted_count !== undefined) parts.push(`upserted_count ${digest.upserted_count}`);
  if (digest.embed_total_tokens !== undefined) parts.push(`embed_total_tokens ${digest.embed_total_tokens}`);
  if (digest.match_count !== undefined) parts.push(`${digest.match_count} matches`);
  const top = digest.top?.[0];
  if (top !== undefined) parts.push(`top _score ${top._score}`);
  return parts.length === 0 ? "—" : parts.join(" · ");
}

function callRows(calls: PineconeCall[]): string {
  return calls
    .map((call) => {
      const ok = call.http_status >= 200 && call.http_status < 300;
      const digestName = call.evidence_file.replace(/^evidence\//, "");
      const rawLink = `<a href="evidence/${esc(digestName)}" target="_blank" rel="noopener noreferrer">raw digest ↗</a>`;
      const topDoc = call.response_digest.top?.[0];
      return `<div class="call" data-call="${esc(call.call_id)}" data-step="${esc(call.step)}" data-status="${call.http_status}">
      <div class="cid">${esc(call.call_id)}<br>${esc(kstStamp(call.at))}</div>
      <div>
        <div><span class="step">${esc(call.step)}</span> <span class="http ${ok ? "ok" : "fail"}">HTTP ${call.http_status}${ok ? "" : " FAILED"}</span> · ${call.latency_ms} ms · ${call.method}</div>
        <div class="path">${esc(call.path)}</div>
        <div class="dig">req: ${esc(requestSummary(call))}</div>
        <div class="dig">res: ${esc(responseSummary(call))}${topDoc === undefined ? "" : ` · top _id ${esc(topDoc._id)}`}</div>
        <div>${rawLink}</div>
      </div>
    </div>`;
    })
    .join("\n");
}

function renderEvidence(ledger: Ledger): string {
  const calls = ledger.pinecone_calls;
  // P5 shows the latest run by default; earlier runs fold away as history (not graded by SV6).
  const current = runCalls(ledger);
  const history = historyCalls(ledger);
  const apiVersion = calls.at(0)?.api_version ?? "2026-10";
  const gateway = calls.at(0)?.gateway ?? "http://sprite.internal/v1/gateway/pinecone/<connection_id>";
  const fallback = calls.some((call) => call.step === "vectors.upsert" || call.step === "vectors.query");
  const mock = isMock(ledger);
  return `<section class="panel scan" id="p5" aria-labelledby="p5-title">
  <h2 id="p5-title"><span class="pno">P5</span> PINECONE EVIDENCE — every gateway call, captured</h2>
  <p class="banner">via ${esc(gateway)} · X-Pinecone-Api-Version: ${esc(apiVersion)} · no API key in the Sprite</p>
  ${fallback ? `<p class="banner warn">transport: vector-fallback — the documents API was blocked by the connector; Repeat Offender used vectors/upsert + query.</p>` : ""}
  ${mock ? `<p class="banner mock">mock gateway — local fixtures, no network call</p>` : ""}
  <p class="runhead"><b>LATEST RUN ${esc(ledger.run.id)}</b> — ${current.length} call${current.length === 1 ? "" : "s"} (graded by SV6)</p>
  ${current.length === 0 ? `<p class="legend">No gateway calls recorded for this run.</p>` : callRows(current)}
  ${history.length === 0 ? "" : `<details class="p5hist"><summary>HISTORY (not graded) — ${history.length} call${history.length === 1 ? "" : "s"} from earlier runs</summary>\n${callRows(history)}\n</details>`}
</section>`;
}

function renderNightShift(ledger: Ledger): string {
  const run = ledger.run;
  const trigger =
    run.trigger === "automation" ? "Sprites automation" : run.trigger === "forgive" ? "forgive" : "manual test trigger";
  const preRun = ledger.checkpoints.find((entry) => entry.kind === "pre-run" && entry.at === run.started_at);
  const versionLine =
    preRun === undefined
      ? `LEDGER v${ledger.ledger_version}`
      : `LEDGER v${preRun.ledger_version_before} → v${preRun.ledger_version_after}${preRun.ledger_version_before === preRun.ledger_version_after ? " (unchanged — same input, same hash)" : ""}`;
  const steps = run.steps
    .map(
      (step) =>
        `<div class="prompt">&gt; ${esc(step.name)} <span class="ms">${step.ms}ms</span> ${step.ok ? "✓" : "✗ FAILED"}</div>`,
    )
    .join("\n");
  const ckpts = ledger.checkpoints
    .slice(-5)
    .map(
      (entry) => `<div class="ckpt" data-checkpoint="${esc(entry.checkpoint_id)}">
      <div class="cid">${esc(entry.checkpoint_id)}</div>
      <div>kind ${esc(entry.kind)} · v${entry.ledger_version_before} → v${entry.ledger_version_after}</div>
      <div>sha256 ${esc(entry.ledger_sha256_before.slice(0, 12))}… → ${esc(entry.ledger_sha256_after.slice(0, 12))}…</div>
      <div>${entry.kind === "undo-forgive" ? "info" : "restore"}: ${esc(entry.restorable_by)}</div>
    </div>`,
    )
    .join("\n");
  return `<section class="panel scan" id="p6" aria-labelledby="p6-title">
  <h2 id="p6-title"><span class="pno">P6</span> NIGHT SHIFT — automation &amp; checkpoints</h2>
  <p class="woke">WOKE ${esc(kstTime(run.started_at))} (${esc(trigger)})</p>
  <p class="runmeta">${esc(run.id)} · ${esc(versionLine)} · duration ${run.duration_ms} ms · ${esc(kstStamp(run.started_at))} → ${esc(kstStamp(run.finished_at))}</p>
  <p class="legend">Checkpoint first, then audit.</p>
  ${steps}
  <p class="runmeta">${run.next_run_at === null ? "NEXT RUN —" : `NEXT RUN ${esc(kstStamp(run.next_run_at))}`}</p>
  ${ckpts.length === 0 ? `<p class="legend">No checkpoint yet (first run has nothing to snapshot).</p>` : ckpts}
</section>`;
}

function renderForgiveAndResurrection(ledger: Ledger): string {
  const forgiven = ledger.receipt.counts.forgiven;
  const restores = ledger.checkpoints.filter((entry) => entry.kind === "undo-forgive");
  // Stable sort keeps checkpoints first when timestamps tie.
  const log = [...restores, ...ledger.forgiveness_log]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((entry) => {
      const versions = `v${entry.ledger_version_before} → v${entry.ledger_version_after}`;
      const checkpoint = esc(entry.checkpoint_id);
      const at = esc(kstStamp(entry.at));
      if ("kind" in entry) {
        const { ledger_sha256_before: before, ledger_sha256_after: after } = entry;
        const baseCheckpoint = entry.checkpoint_id.replace(/-undo(-\d+)?$/, "");
        const forgiveness = ledger.forgiveness_log.find((item) => item.checkpoint_id === baseCheckpoint);
        const receipt = forgiveness
          ? ` · receipt hash back to ${esc(shortHash(forgiveness.before_hash))} (identical to pre-forgive)`
          : "";
        return `<div class="fgrow undone" data-checkpoint="${checkpoint}">
          <b>UNDONE</b> · restored ${versions} · ${at} · checkpoint ${checkpoint}
          <div>ledger sha256 ${esc(shortHash(before))} → ${esc(shortHash(after))}${before === after ? " (identical)" : ""}${receipt}</div>
        </div>`;
      }
      return `<div class="fgrow" data-forgive="${esc(entry.id)}">
      <b>FORGIVEN</b> · ${esc(entry.id)} · ${esc(entry.item_id)} · ${at} · ${versions} · ${esc(shortHash(entry.before_hash))} → ${esc(shortHash(entry.after_hash))}
      <div>checkpoint ${checkpoint} · call ${esc(entry.pinecone_call_id)} · undo: <code>krampus undo forgive ${checkpoint}</code></div>
      <div class="legend">${esc(entry.note)}</div>
    </div>`;
    })
    .join("\n");

  const plan = ledger.resurrection;
  let planHtml: string;
  if (plan === null) {
    planHtml = `<p class="legend">No repeat offender to resurrect yet.</p>`;
  } else {
    const item = ledger.items.find((candidate) => candidate.id === plan.item_id);
    const repo = item?.repo ?? plan.item_id.split(":")[1] ?? "";
    const kind = plan.kind ?? "revive";
    const planTitle = kind === "archive" ? "Archive plan" : "Resurrection plan";
    const kindNote =
      kind === "archive"
        ? `<p class="banner">Archive plan: this item is two years or more past its rule's line, so the useful move is to archive it cleanly — not to revive it.</p>`
        : "";
    const steps = plan.steps
      .map(
        (step) =>
          `<div class="step"><b>${step.order === 1 ? "1)" : step.order === 2 ? "2)" : "3)"} ${esc(step.title)} (${step.minutes} min)</b><div>${esc(step.detail)}</div></div>`,
      )
      .join("\n");
    planHtml = `<div class="plan" id="resurrection" data-item="${esc(plan.item_id)}" data-kind="${kind}">
      <h3>${planTitle} · ${esc(repo)} · 3 × 30 min</h3>
      ${kindNote}
      <p class="legend">${esc(plan.score_formula)}</p>
      <p>${esc(plan.why)}</p>
      ${steps}
      <p class="legend">Cites: ${plan.cited_doc_ids.map((id) => esc(id)).join(" · ") || "—"}</p>
      <details open><summary>Issue draft — draft only (not created)</summary><pre>${esc(plan.issue_draft.title)}\n\n${esc(plan.issue_draft.body)}</pre></details>
      <p class="legend">Draft only — Krampus does not open issues for you</p>
    </div>`;
  }

  return `<section class="panel" id="p7" aria-labelledby="p7-title">
  <h2 id="p7-title"><span class="pno">P7</span> FORGIVE LOG &amp; RESURRECTION PLAN</h2>
  <div class="flow">
    <div><b>1 · FORGIVE</b><code>krampus forgive &lt;item_id&gt;</code>Marks the receipt forgiven and upserts status "forgiven" to Pinecone (same _id, forgiven_count+1). Ledger version +1 → new receipt hash.</div>
    <div><b>2 · CHECKPOINT</b><code>cp-&lt;utc&gt;</code>Krampus saves the previous ledger.json + sha256 BEFORE the change. Nothing is deleted.</div>
    <div><b>3 · UNDO</b><code>krampus undo forgive &lt;checkpoint_id&gt;</code>Restores the snapshot with the same version and the same receipt hash.</div>
  </div>
  <p class="legend">Forgiving never erases the record: the REPEAT OFFENDER badge stays on the receipt.</p>
  ${forgiven > 0 ? `<p class="banner">CURRENT STATE: ${forgiven} forgiven · ledger v${ledger.ledger_version} · receipt hash ${esc(shortHash(ledger.receipt.hash))}</p>` : ""}
  ${log.length === 0 ? `<p class="legend">No forgiveness yet. Run <code>krampus forgive &lt;item_id&gt;</code>.</p>` : log}
  <h3>One repo. Three 30-minute steps. Cited from the reconstructed past-year receipts in Pinecone.</h3>
  ${planHtml}
</section>`;
}

function renderReproduce(ledger: Ledger): string {
  const firstNaughty = ledger.items.find((item) => item.kind === "naughty");
  const searchBody =
    firstNaughty === undefined
      ? JSON.stringify({
          score_by: [
            { type: "text", fields: ["body"], query: "N1 mg-mg-mg/krampus Add retry to the scheduler" },
            { type: "embed", fields: ["body"], query: "N1 mg-mg-mg/krampus Add retry to the scheduler" },
          ],
          fusion: { type: "rrf" },
          top_k: 5,
          filter: { repo: { $eq: "mg-mg-mg/krampus" } },
          include_fields: ["title", "repo", "year", "rule_id", "evidence_url"],
        })
      : JSON.stringify(buildSearchRequest(firstNaughty));
  const auditCmd = `krampus audit --explain --verify --ledger ${SPRITE_LEDGER}`;
  const verifyCmd = `krampus verify --ledger ${SPRITE_LEDGER} --evidence ${SPRITE_EVIDENCE}`;
  const curlCmd = `curl -sS -X POST "$GW_PINECONE/indexes/krampus/namespaces/y2025/documents/search" \\\n  -H 'Content-Type: application/json' -H 'X-Pinecone-Api-Version: 2026-10' \\\n  -d '${searchBody}'`;
  const forgiveCmd = `krampus forgive <item_id>`;
  const undoCmd = `krampus undo forgive <checkpoint_id>`;
  return `<section class="panel" id="p8" aria-labelledby="p8-title">
  <h2 id="p8-title"><span class="pno">P8</span> REPRODUCE</h2>
  <p class="legend">Every number on this page comes from ledger.json — nothing is typed by hand.</p>
  <pre class="cmd"># rebuild the ledger with reasons and the self-grade
$ ${esc(auditCmd)}

# recompute the 8 self-checks from the saved ledger and evidence
$ ${esc(verifyCmd)}

# call the same Pinecone search directly through the Sprites gateway
$ ${esc(curlCmd)}

# forgive and undo
$ ${esc(forgiveCmd)}
$ ${esc(undoCmd)}</pre>
  <div class="p8links">
    <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">github.com/mg-mg-mg/krampus ↗</a>
    <span>Built during Hack-mas 2026 · mg_nomad / Independent</span>
  </div>
</section>`;
}

function renderLook(): string {
  return `<section class="look" aria-labelledby="look-title">
  <h2 id="look-title">What am I looking at?</h2>
  <ol>
    <li>Krampus runs on a Fly.io Sprite and turns unfinished GitHub work into an Official Coal Receipt: one rule, one measurement, one evidence link per verdict.</li>
    <li>Receipts are stored by year in Pinecone. A hybrid search finds the same repo flagged before and stamps it REPEAT OFFENDER.</li>
    <li>Read P1 for the receipt, P2 for the measured self-grade, P3 for every verdict, P4 for past-year matches, P5 for Pinecone calls, P6 for checkpoints, P7 for forgive and the 30-minute plan, P8 to reproduce.</li>
  </ol>
</section>`;
}

function renderToc(): string {
  const items: [string, string][] = [
    ["p1", "P1 Receipt"],
    ["p2", "P2 Self-grade"],
    ["p3", "P3 Verdicts"],
    ["p4", "P4 Repeat docket"],
    ["p5", "P5 Pinecone calls"],
    ["p6", "P6 Night shift"],
    ["p7", "P7 Forgive + plan"],
    ["p8", "P8 Reproduce"],
  ];
  return `<nav class="toc" aria-label="Control Room sections">${items
    .map(([id, label]) => `<a href="#${id}">${label}</a>`)
    .join("")}</nav>`;
}

export function renderControlRoom(ledger: Ledger): string {
  const issued = kstStamp(ledger.receipt.issued_at);
  const auditYear = Number(kstDate(ledger.receipt.issued_at).slice(0, 4));
  const mock = isMock(ledger);
  const header = `<header class="head">
    <pre class="ascii" aria-hidden="true">${esc(ASCII_KRAMPUS)}</pre>
    <div>
      <h1>KRAMPUS CONTROL ROOM · NAUGHTY LIST DIVISION</h1>
      <p class="sub">SPRITE: <b>${esc(ledger.run.sprite)}</b></p>
      <p class="sub">RUN ${esc(ledger.run.id)} · LEDGER v${ledger.ledger_version} · ISSUED ${esc(issued)} <span data-utc="${esc(ledger.receipt.issued_at)}"></span></p>
    </div>
  </header>`;
  const ticker = `OFFICIAL COAL RECEIPT · NIGHTLY AT 23:59 KST · LAST RUN ${kstStamp(ledger.run.started_at)} · NO APPEALS, ONLY EVIDENCE`;
  const counts = ledger.receipt.counts;
  const description = `${counts.naughty} naughty · ${counts.nice} nice · ${counts.excluded} excluded · ${counts.forgiven} forgiven · SELF-GRADE ${ledger.self_verification.passed}/${ledger.self_verification.total} — Official Coal Receipts for unfinished public GitHub work, repeat offenders across years in Pinecone, reversible forgive.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="Krampus Control Room — ${esc(ledger.receipt.id)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<link rel="icon" href="${esc(ICON_HREF)}">
<title>Krampus Control Room — ${esc(ledger.receipt.id)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="ticker" aria-hidden="true"><span>${esc(ticker)} · ${esc(ticker)}</span></div>
<div class="wrap">
${mock ? mockBar() : ""}
<div class="lights" aria-hidden="true"><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i><i class="bulb"></i></div>
${header}
${renderLook()}
${renderToc()}
<div class="tinsel" aria-hidden="true"></div>
${renderAdapters(ledger)}
${renderReceipt(ledger)}
<div class="tinsel" aria-hidden="true"></div>
${renderSelfGrade(ledger)}
<div class="tinsel" aria-hidden="true"></div>
${renderLedgerPanel(ledger)}
<div class="tinsel" aria-hidden="true"></div>
${renderDocket(ledger, auditYear)}
<div class="tinsel" aria-hidden="true"></div>
${renderEvidence(ledger)}
<div class="tinsel" aria-hidden="true"></div>
${renderNightShift(ledger)}
<div class="tinsel" aria-hidden="true"></div>
${renderForgiveAndResurrection(ledger)}
<div class="tinsel" aria-hidden="true"></div>
${renderReproduce(ledger)}
<footer class="foot">Krampus is a personal agent running on a Fly.io Sprite. Public GitHub data only — private repositories are filtered out at the source (visibility=public, repo.private === false). No API keys in the Sprite.</footer>
</div>
</body>
</html>
`;
}
