// Krampus CLI:
//   krampus audit [--explain] [--verify] [--ledger <path>] [--root <dir>]
//   krampus verify --ledger <path> --evidence <dir>
//   krampus forgive <item_id> [--root <dir>]
//   krampus undo forgive <checkpoint_id> [--root <dir>]
//   krampus render --ledger <path> [--out <path>]
// MOCK=1 runs the whole pipeline against fixtures/mock-github.json and an in-process Pinecone stand-in.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Ledger } from "./types.ts";
import { runAudit, type AuditRuntime } from "./audit.ts";
import { forgiveItem, undoForgive, type ForgiveRuntime } from "./forgive.ts";
import { computeSelfVerification } from "./self-grade.ts";
import { renderControlRoom } from "./render.ts";
import { parseLedger } from "./schema.ts";
import { OtelLogger } from "./logger.ts";
import { CallRecorder } from "./recorder.ts";
import { localEmbedding } from "./embedding.ts";
import { AdapterStatusTracker, retryPolicyFromEnv, type RetryEvent } from "./resilience.ts";
import { PineconeApi } from "./pinecone-api.ts";
import { buildMockRuntime, INDEX_NAME, MOCK_GATEWAY_LABEL } from "./mock-runtime.ts";
import {
  GitHubGatewayClient,
  SpritesPineconeTransport,
  discoverConnector,
  type ConnectorDiscovery,
} from "./gateway-transport.ts";
import { collectGitHubSnapshot, githubLinkToApiPath } from "./github-live.ts";
import { krampusPaths, readLedgerFile } from "./store.ts";

interface Args {
  positional: string[];
  flags: Map<string, string | true>;
}

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    if (token.startsWith("--")) {
      const name = token.slice(2);
      const next = argv[index + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(name, next);
        index += 1;
      } else {
        flags.set(name, true);
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function flagString(args: Args, name: string): string | null {
  const value = args.flags.get(name);
  return typeof value === "string" ? value : null;
}

function isMock(args: Args): boolean {
  return process.env.MOCK === "1" || args.flags.has("mock");
}

function defaultRoot(args: Args): string {
  const ledgerFlag = flagString(args, "ledger");
  if (ledgerFlag !== null) return dirname(resolve(ledgerFlag));
  const rootFlag = flagString(args, "root");
  if (rootFlag !== null) return resolve(rootFlag);
  if (process.env.KRAMPUS_ROOT !== undefined && process.env.KRAMPUS_ROOT.length > 0)
    return resolve(process.env.KRAMPUS_ROOT);
  if (existsSync("/home/sprite/krampus")) return "/home/sprite/krampus";
  return resolve("./krampus-data");
}

interface RuntimeBundle {
  runtime: AuditRuntime;
  forgiveRuntime: ForgiveRuntime;
}

async function requireConnector(provider: string): Promise<ConnectorDiscovery> {
  let discovery: ConnectorDiscovery;
  try {
    discovery = await discoverConnector(provider);
  } catch (error) {
    throw new Error(
      `sprite-env not available (${error instanceof Error ? error.message : String(error)}). ` +
        "Run inside the Sprite, or set MOCK=1 for a local fixture run.",
      { cause: error },
    );
  }
  if (discovery.match !== "connected" || discovery.gatewayBaseUrl === null) {
    throw new Error(
      `Sprites connector "${provider}" is not connected (match=${discovery.match}). ` +
        `Fix the connection in the Fly.io dashboard, then rerun: sprite-env connectors find ${provider}`,
    );
  }
  return discovery;
}

async function buildSpriteRuntime(root: string, startSequence: number): Promise<RuntimeBundle> {
  const now = (): Date => new Date();
  const paths = krampusPaths(root);
  const pineconeDiscovery = await requireConnector("pinecone");
  const githubDiscovery = await requireConnector("github");
  const pineconeBase = pineconeDiscovery.gatewayBaseUrl ?? "";
  const githubBase = githubDiscovery.gatewayBaseUrl ?? "";

  const logger = new OtelLogger({
    logPath: paths.otelFile,
    clock: now,
    baseAttributes: { "service.mode": "sprite", "krampus.sprite": "krampus-1" },
  });
  const recorder = new CallRecorder({
    evidenceDir: paths.evidenceDir,
    clock: now,
    gatewayLabel: MOCK_GATEWAY_LABEL,
    startSequence,
  });
  const policy = retryPolicyFromEnv(process.env);
  const githubTracker = new AdapterStatusTracker("github", "oauth-connector");
  const pineconeTracker = new AdapterStatusTracker("pinecone", "documents");
  const onRetry = (provider: string) => (event: RetryEvent) =>
    logger.warn("adapter.retry", {
      "krampus.provider": provider,
      "krampus.attempt": event.attempt,
      "http.response.status_code": event.status ?? 0,
      "krampus.failure_kind": event.kind,
      "krampus.retry_delay_ms": event.delayMs,
    });
  const transport = new SpritesPineconeTransport({
    gatewayBaseUrl: pineconeBase,
    policy,
    tracker: pineconeTracker,
    onRetry: onRetry("pinecone"),
  });
  const pinecone = new PineconeApi({
    transport,
    recorder,
    logger,
    indexName: INDEX_NAME,
    embed: (text) => localEmbedding(text, 512),
    fallbackDimension: 512,
  });
  const github = new GitHubGatewayClient({
    gatewayBaseUrl: githubBase,
    policy,
    tracker: githubTracker,
    onRetry: onRetry("github"),
  });

  const runtime: AuditRuntime = {
    mode: "sprite",
    adapterStatus: () => {
      pineconeTracker.setTransport(pinecone.transportMode);
      return [githubTracker.snapshot(), pineconeTracker.snapshot()];
    },
    sprite: "krampus-1",
    now,
    loadSnapshot: () => collectGitHubSnapshot(github, { since: "2023-01-01T00:00:00Z", now }),
    checkLink: async (url: string) => {
      const status = githubTracker.snapshot();
      if (status.rate_limit_remaining === 0) return 429;
      if (status.last_status === 401) return 401;
      const apiPath = githubLinkToApiPath(url);
      if (apiPath === null) return 404;
      const response = await github.get(apiPath);
      return response.status;
    },
    pinecone,
    recorder,
    logger,
  };
  return {
    runtime,
    forgiveRuntime: { ...runtime, root },
  };
}

function printSelfGrade(ledger: Ledger): void {
  for (const check of ledger.self_verification.checks) {
    const ratio =
      check.numerator !== undefined && check.denominator !== undefined
        ? ` (${check.numerator}/${check.denominator})`
        : "";
    console.log(`  [${check.passed ? "PASS" : "FAIL"}] ${check.id} ${check.name}${ratio} — ${check.detail}`);
  }
  console.log(`  ${ledger.self_verification.headline}`);
}

function printExplain(ledger: Ledger): void {
  console.log("\nJudgment ledger:");
  for (const item of ledger.items) {
    console.log(`  ${item.kind.toUpperCase()} ${item.id} [${item.rule_id}] ${item.verdict_reason}`);
    if (item.repeat.badge) {
      console.log(
        `    REPEAT OFFENDER ×${item.repeat.count} years=${item.repeat.years.join(",")} matches=${item.repeat.matches
          .map((match) => `${match.namespace}:${match.doc_id}(${match.score},${match.anchor})`)
          .join(" ")}`,
      );
    }
    for (const considered of item.repeat.considered) {
      console.log(`    not counted ${considered.namespace}: ${considered.outcome} — ${considered.reason}`);
    }
  }
  console.log("\nExcluded (exclusion is a verdict too):");
  for (const entry of ledger.excluded) {
    console.log(`  ${entry.rule_id} ${entry.code} ${entry.id} — ${entry.reason}`);
  }
  if (ledger.resurrection !== null) {
    console.log(`\nResurrection plan → ${ledger.resurrection.item_id} (score ${ledger.resurrection.score})`);
    console.log(`  ${ledger.resurrection.score_formula}`);
    console.log(`  ${ledger.resurrection.why}`);
    for (const step of ledger.resurrection.steps) {
      console.log(`  ${step.order}) ${step.title} (${step.minutes} min) — ${step.detail}`);
    }
  } else {
    console.log("\nResurrection plan: none (no open repeat offender)");
  }
}

async function commandAudit(args: Args): Promise<number> {
  const root = defaultRoot(args);
  const mock = isMock(args);
  const triggerFlag = flagString(args, "trigger");
  const trigger = triggerFlag === "automation" ? "automation" : "manual";

  const paths = krampusPaths(root);
  const existing = existsSync(paths.ledgerFile) ? readLedgerFile(paths) : null;
  const startSequence = existing?.pinecone_calls.length ?? 0;
  const bundle: RuntimeBundle = mock
    ? buildMockRuntime({
        root,
        now: () => new Date(),
        startSequence,
        documentsApiForbidden: process.env.MOCK_FORBID_DOCUMENTS === "1",
      })
    : await buildSpriteRuntime(root, startSequence);
  const result = await runAudit(bundle.runtime, {
    root,
    trigger,
    explain: args.flags.has("explain"),
    verify: args.flags.has("verify"),
  });
  const ledger = result.ledger;
  console.log(
    `Krampus audit · mode ${mock ? "MOCK (local fixtures — not a live Sprite run)" : "sprite"} · sprite ${ledger.run.sprite}`,
  );
  console.log(
    `ledger        ${result.ledgerPath} (v${ledger.ledger_version}${result.versionChanged ? " · changed" : " · unchanged"} · ${ledger.receipt.hash.slice(0, 26)}…)`,
  );
  console.log(
    `receipt       ${ledger.receipt.counts.naughty} naughty · ${ledger.receipt.counts.nice} nice · ${ledger.receipt.counts.excluded} excluded · ${ledger.receipt.counts.forgiven} forgiven · ${ledger.receipt.counts.repeat_offenders} repeat offender(s)`,
  );
  if (ledger.receipt.repeat_badge !== null)
    console.log(`badge         ${ledger.receipt.repeat_badge.label} · ${ledger.receipt.repeat_badge.item_id}`);
  console.log(`calls         ${ledger.pinecone_calls.length} gateway call(s) · evidence ${paths.evidenceDir}`);
  console.log(`html          ${result.htmlPath}`);
  console.log(`self-grade    ${ledger.self_verification.headline}`);
  if (ledger.run.adapters) {
    const summary = ledger.run.adapters.map(
      (a) => `${a.provider}: ${a.state} · ${a.provider === "pinecone" ? a.transport + " · " : ""}${a.note}`,
    );
    console.log(`adapters      ${summary.join(" | ")}`);
  }
  if (args.flags.has("explain")) printExplain(ledger);
  if (args.flags.has("verify")) {
    console.log("\nSelf-verification:");
    printSelfGrade(ledger);
  }
  return 0;
}

async function commandVerify(args: Args): Promise<number> {
  const ledgerPath = flagString(args, "ledger");
  const evidenceDir = flagString(args, "evidence");
  if (ledgerPath === null || evidenceDir === null) {
    console.error("usage: krampus verify --ledger <path> --evidence <dir>");
    return 2;
  }
  const ledger = parseLedger(JSON.parse(readFileSync(ledgerPath, "utf8")));
  const html = renderControlRoom(ledger);
  const verification = computeSelfVerification({
    ledger,
    html,
    evidenceDir: resolve(evidenceDir),
    now: new Date(),
  });
  ledger.self_verification = verification;
  printSelfGrade(ledger);
  return verification.passed === verification.total ? 0 : 1;
}

async function commandForgive(args: Args): Promise<number> {
  const itemId = args.positional[0];
  if (itemId === undefined) {
    console.error("usage: krampus forgive <item_id> [--root <dir>]");
    return 2;
  }
  const root = defaultRoot(args);
  const mock = isMock(args);
  const paths = krampusPaths(root);
  const existing = readLedgerFile(paths);
  if (existing === null) {
    console.error(`no ledger at ${paths.ledgerFile} — run "krampus audit" first`);
    return 2;
  }
  const startSequence = existing.pinecone_calls.length;
  const bundle: RuntimeBundle = mock
    ? buildMockRuntime({
        root,
        now: () => new Date(),
        startSequence,
        documentsApiForbidden: process.env.MOCK_FORBID_DOCUMENTS === "1",
      })
    : await buildSpriteRuntime(root, startSequence);
  const result = await forgiveItem(bundle.forgiveRuntime, itemId);
  console.log(`✓ forgiven  ${itemId}`);
  console.log(
    `ledger v${result.versionBefore} → v${result.versionAfter} · hash ${result.hashBefore.slice(0, 20)}… → ${result.hashAfter.slice(0, 20)}…`,
  );
  console.log(`checkpoint ${result.checkpointId} · call ${result.entry.pinecone_call_id}`);
  console.log(`restorable: krampus undo forgive ${result.checkpointId}`);
  return 0;
}

async function commandUndo(args: Args): Promise<number> {
  const checkpointId = args.positional[0];
  if (checkpointId === undefined) {
    console.error("usage: krampus undo forgive <checkpoint_id> [--root <dir>]");
    return 2;
  }
  const root = defaultRoot(args);
  const mock = isMock(args);
  const paths = krampusPaths(root);
  const existing = readLedgerFile(paths);
  if (existing === null) {
    console.error(`no ledger at ${paths.ledgerFile}`);
    return 2;
  }
  const bundle: RuntimeBundle = mock
    ? buildMockRuntime({
        root,
        now: () => new Date(),
        startSequence: existing.pinecone_calls.length,
        documentsApiForbidden: process.env.MOCK_FORBID_DOCUMENTS === "1",
      })
    : await buildSpriteRuntime(root, existing.pinecone_calls.length);
  const result = await undoForgive(bundle.forgiveRuntime, checkpointId);
  console.log(
    `✓ restored · ledger v${result.version} · hash ${result.hash.slice(0, 20)}… ${result.identical ? "(identical)" : "(differs)"}`,
  );
  return result.identical ? 0 : 1;
}

async function commandRender(args: Args): Promise<number> {
  const ledgerPath = flagString(args, "ledger");
  if (ledgerPath === null) {
    console.error("usage: krampus render --ledger <path> [--out <path>]");
    return 2;
  }
  const ledger = parseLedger(JSON.parse(readFileSync(ledgerPath, "utf8")));
  const html = renderControlRoom(ledger);
  const out = flagString(args, "out");
  if (out === null) {
    process.stdout.write(html);
  } else {
    writeFileSync(out, html, "utf8");
    console.log(`html ${out}`);
  }
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const command = args.positional[0];
  try {
    switch (command) {
      case "audit":
        return await commandAudit(args);
      case "verify":
        return await commandVerify(args);
      case "forgive":
        return await commandForgive({ ...args, positional: args.positional.slice(1) });
      case "undo": {
        const sub = args.positional[1];
        if (sub !== "forgive") {
          console.error("usage: krampus undo forgive <checkpoint_id> [--root <dir>]");
          return 2;
        }
        return await commandUndo({ ...args, positional: args.positional.slice(2) });
      }
      case "render":
        return await commandRender(args);
      default:
        console.log(
          [
            "krampus — Official Coal Receipts for your broken promises, repeat offenders in Pinecone.",
            "",
            "  krampus audit [--explain] [--verify] [--root <dir>]   run the audit (MOCK=1 for local fixtures)",
            "  krampus verify --ledger <path> --evidence <dir>       recompute the 8 self-checks",
            "  krampus forgive <item_id> [--root <dir>]              forgive an item (reversible)",
            "  krampus undo forgive <checkpoint_id> [--root <dir>]   restore the checkpoint",
            "  krampus render --ledger <path> [--out <path>]         render the Control Room HTML",
          ].join("\n"),
        );
        return command === undefined || command === "help" || command === "--help" ? 0 : 2;
    }
  } catch (error) {
    console.error(`krampus: ${error instanceof Error ? error.message : String(error)}`);
    if (process.env.KRAMPUS_DEBUG === "1" && error instanceof Error && error.stack !== undefined)
      console.error(error.stack);
    return 1;
  }
}

if (import.meta.main) {
  const code = await main(Bun.argv.slice(2));
  process.exit(code);
}
