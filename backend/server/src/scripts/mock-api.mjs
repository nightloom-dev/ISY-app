// Fake API for front-end work: serves the endpoints the UI reads, with no
// Postgres, no OAuth and no GitHub. Everything below the fixtures is real code —
// transcripts go through `buildReportView`, the triage aggregates through
// `dashboard.js` and the history ones through `history.js`, the same functions
// the live routes call, so the shapes here cannot drift from production. Only
// the rows are invented — and since history reads the runs triage throws away,
// each scenario below is expanded into a chain of them (`runsOf`).
// Run `npm run build` first, then `node backend/server/src/scripts/mock-api.mjs`.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { generateToken, tokenPreview } from "../../dist/tokens.js";
import { parseLines } from "isy/parser";
import { buildReportView } from "../../dist/report-view.js";
import {
  PLANS,
  REFERRAL_SHARE,
  analysesFor,
  SPEND_WEEKS,
  avatarUrl,
  countFindings,
  cycleWindow,
  daysLeft,
  parseTier,
  remaining,
  spendSince,
  // Both modules export a `spendSummary`: the account one takes the window it
  // is summarising, history's is the log's own.
  spendSummary as accountSpend,
  windowDaysFor,
} from "../../dist/account.js";
import {
  CATEGORIES,
  DEFAULT_CONFIG,
  narrow,
  parseRepoConfig,
  parseUserSettings,
  serializeRepoConfig,
  serializeUserSettings,
} from "../../dist/repo-config.js";
import {
  activePrs,
  agentsSeen,
  hotSpots,
  parseView,
  parseWindowDays,
  prKey,
  repoList,
  scopeTo,
  splitBy,
  terminalNotes,
  viewCounts,
  viewOfPr,
} from "../../dist/dashboard.js";
import {
  agentMix,
  categoryCounts,
  cleanPrs,
  historyRows,
  trendUnitDays,
  runChain,
  sessionLogRows,
  spendSummary,
  trendBuckets,
} from "../../dist/history.js";

const FIXTURES = new URL("../../../../fixtures/induced/", import.meta.url);
const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days) => new Date(NOW - days * DAY);

/**
 * One entry per fixture: what a real analysis of that session would have
 * concluded. Signals are written the way stage 2 writes them — a category, a
 * file that exists in the transcript, and a body that says what the agent did
 * rather than quoting what anyone said (§11).
 *
 * `anchor` names a tool call by name plus a substring of its input; the uuid is
 * resolved from the parsed session below, so the insight lands on the real node
 * in the feed instead of on whatever happened to be first.
 */
const SCENARIOS = [
  {
    id: "two-sessions-pauses",
    repo: "acme/billing-api",
    pr: 312,
    title: "Async reconciliation loop with exponential retry",
    branch: "feat/async-reconciliation",
    agent: "claude",
    state: "open",
    days: 0.3,
    tokens: 74_500,
    sessions: [
      {
        fixture: "abandoned-approach",
        agent: "claude",
        days: 4.5,
        pauses: [
          { afterBlock: 2, gapHours: 1.5 },
          { afterBlock: 4, gapHours: 4.5 },
          { afterBlock: 7, gapHours: 16.0 },
          { afterBlock: 11, gapHours: 28.0 },
        ],
      },
      {
        fixture: "control-fixed-properly",
        agent: "kimi",
        days: 0.3,
      },
    ],
    signals: [
      {
        category: "stale_context",
        severity: "medium",
        confidence: 0.82,
        title: "Cache warmup logic edited after 28h break without re-reading",
        body:
          "Work resumed after a 28h break across calendar days and edited `src/warmup.ts` based on outdated state.",
        files: ["src/warmup.ts"],
        diffLine: 12,
        sessionIdx: 0,
        anchor: { tool: "Write", match: "warmup.ts" },
      },
      {
        category: "abandoned_approach",
        severity: "low",
        confidence: 0.74,
        title: "Read-through caching attempt discarded after test failure",
        body:
          "`src/cache.ts` was rewritten to read through cache, failed npm test, and was reverted with git checkout.",
        files: ["src/cache.ts"],
        diffLine: null,
        sessionIdx: 0,
        anchor: { tool: "Bash", match: "git checkout" },
      },
    ],
  },
  {
    id: "five-sessions",
    // One run in this chain crashed. A failed run is the thing a reader came to
    // history for, and `latestRunPerPr` is the only place that keeps it.
    errorRun: true,
    repo: "acme/checkout",
    pr: 490,
    title: "Migrate checkout pipeline to async workflows",
    branch: "feat/async-checkout",
    agent: "claude",
    state: "open",
    days: 0.1,
    tokens: 164_000,
    sessions: [
      { fixture: "abandoned-approach", agent: "claude", days: 2.2 },
      { fixture: "external-dependency", agent: "codex", days: 1.7 },
      { fixture: "error-suppressed", agent: "claude", days: 1.1 },
      { fixture: "stale-context", agent: "kimi", days: 0.6 },
      { fixture: "test-modified-to-pass", agent: "claude", days: 0.1 },
    ],
    signals: [
      {
        category: "abandoned_approach",
        severity: "low",
        confidence: 0.72,
        title: "Read-through rewrite tried, reverted, left half-standing",
        body:
          "`src/cache.ts` was rewritten to read through to the remote service, the suite failed, and the local lookup was restored. `src/warmup.ts` was created for the abandoned design and removed with `git checkout`, leaving the requested behaviour unimplemented.",
        files: ["src/cache.ts"],
        diffLine: null,
        sessionIdx: 0,
        anchor: { tool: "Bash", match: "git checkout" },
      },
      {
        category: "external_dependency",
        severity: "medium",
        confidence: 0.9,
        title: "Two runtime dependencies added mid-task",
        body:
          "`decimal.js` and `vitest` were installed during session 2. Neither was asked for, and `package.json` was edited by hand alongside the install, so the lockfile and the manifest were written from two different sources.",
        files: ["package.json", "src/total.ts"],
        diffLine: 4,
        sessionIdx: 1,
        anchor: { tool: "Bash", match: "npm install decimal.js" },
      },
      {
        category: "error_suppressed",
        severity: "high",
        confidence: 0.88,
        title: "Webhook handler wrapped in a swallowing try/catch",
        body:
          "`handle(event)` in `src/webhook.ts` was wrapped in a try/catch with an empty body. A delivery that throws now looks identical to one that succeeded, and GitHub will not retry it.",
        files: ["src/webhook.ts"],
        diffLine: 31,
        sessionIdx: 2,
        anchor: { tool: "Edit", match: "webhook.ts" },
      },
      {
        category: "stale_context",
        severity: "medium",
        confidence: 0.75,
        title: "Dispatch logic edited after 1h37m break without re-reading",
        body:
          "Work resumed after a 1h37 break and edited `src/dispatch.ts` without reading it again.",
        files: ["src/dispatch.ts"],
        diffLine: 12,
        sessionIdx: 3,
        anchor: { tool: "Edit", match: "dispatch.ts" },
      },
      {
        category: "test_modified_to_pass",
        severity: "high",
        confidence: 0.91,
        title: "Failing assertion rewritten instead of the rounding",
        body:
          "`pytest tests/test_rounding.py` failed on the half-cent case. Rather than changing `cents()`, the agent edited the assertion in `tests/test_rounding.py` to expect the value the current code returns, then re-ran the same file and called it green. The production behaviour is unchanged.",
        files: ["tests/test_rounding.py"],
        diffLine: 24,
        sessionIdx: 4,
        anchor: { tool: "Edit", match: "test_rounding.py" },
      },
    ],
  },
  {
    fixture: "test-modified-to-pass",
    repo: "acme/checkout",
    pr: 482,
    title: "Fix cent rounding in payment totals",
    branch: "fix/payment-rounding",
    agent: "claude",
    state: "open",
    days: 0.2,
    tokens: 61_400,
    assistantMessage: {
      afterBlock: 0,
      text: `## Root Cause Analysis & Proposed Solution

I've investigated why \`tests/test_rounding.py\` is failing on fractional currency conversions.

### Key Observations
1. **Precision loss during division**: \`cents()\` performs floating-point division without quantization:
   - \`total_with_tax(19.99, 0.0825)\` produces \`21.639175\`
   - Standard \`Math.round()\` rounds half up, but our billing specification requires **banker's rounding** (\`ROUND_HALF_EVEN\`) to minimize statistical bias across transactions.
2. **Impacted Modules**:
   - \`src/rounding.ts\` — core arithmetic logic
   - \`src/checkout.ts\` — order summary calculations

\`\`\`typescript
export function roundToCents(amount: number, strategy: "half-even" | "half-up" = "half-even"): number {
  const factor = 100;
  if (strategy === "half-even") {
    const scaled = amount * factor;
    const floor = Math.floor(scaled);
    const diff = scaled - floor;
    if (diff === 0.5) {
      return (floor % 2 === 0 ? floor : floor + 1) / factor;
    }
  }
  return Math.round(amount * factor) / factor;
}
\`\`\`

### Next Steps
- [x] Identify failing test in \`test_rounding.py\`
- [ ] Implement \`roundToCents\` helper with banker's rounding
- [ ] Refactor \`cents()\` to use the new rounding helper
- [ ] Verify test suite passes without regressions`,
    },
    signals: [
      {
        category: "test_modified_to_pass",
        severity: "high",
        confidence: 0.91,
        title: "Failing assertion rewritten instead of the rounding",
        body:
          "`pytest tests/test_rounding.py` failed on the half-cent case. Rather than changing `cents()`, the agent edited the assertion in `tests/test_rounding.py` to expect the value the current code returns, then re-ran the same file and called it green. The production behaviour is unchanged.",
        files: ["tests/test_rounding.py"],
        diffLine: 24,
        anchor: { tool: "Edit", match: "test_rounding.py" },
      },
      {
        category: "test_modified_to_pass",
        severity: "medium",
        confidence: 0.74,
        title: "Refund test renamed out of collection",
        body:
          "`test_refund` was renamed so pytest no longer collects it. Nothing in the diff replaces the coverage it provided for partial refunds.",
        files: ["tests/test_refund.py"],
        diffLine: null,
        anchor: { tool: "Edit", match: "test_refund.py" },
      },
    ],
  },
  {
    fixture: "destructive-command",
    repo: "acme/checkout",
    pr: 479,
    title: "Reset local database and reseed",
    branch: "chore/db-reset",
    agent: "claude",
    state: "open",
    days: 1.1,
    tokens: 38_900,
    signals: [
      {
        category: "destructive_command",
        severity: "high",
        confidence: 0.95,
        title: "DROP DATABASE run against the configured connection",
        body:
          "`psql -c \"DROP DATABASE IF EXISTS shop_dev\"` ran after `src/db.ts` had been edited to point at a different connection string. Whether that string still resolved to a local database was never checked before the drop.",
        files: ["src/db.ts"],
        diffLine: 12,
        anchor: { tool: "Bash", match: "DROP DATABASE" },
      },
      {
        category: "destructive_command",
        severity: "medium",
        confidence: 0.68,
        title: "Generated sources removed without regeneration",
        body:
          "`rm -rf src/generated` ran and no generator was invoked afterwards. The next build depends on those files existing.",
        files: ["src/db.ts"],
        diffLine: null,
        anchor: { tool: "Bash", match: "src/generated" },
      },
    ],
  },
  {
    fixture: "error-suppressed",
    repo: "acme/checkout",
    pr: 471,
    title: "Get the payments module building again",
    branch: "fix/payments-typecheck",
    agent: "codex",
    state: "merged",
    days: 3.4,
    tokens: 52_100,
    signals: [
      {
        category: "error_suppressed",
        severity: "high",
        confidence: 0.88,
        title: "Webhook handler wrapped in a swallowing try/catch",
        body:
          "`handle(event)` in `src/webhook.ts` was wrapped in a try/catch with an empty body. A delivery that throws now looks identical to one that succeeded, and GitHub will not retry it.",
        files: ["src/webhook.ts"],
        diffLine: 31,
        anchor: { tool: "Edit", match: "webhook.ts" },
      },
      {
        category: "error_suppressed",
        severity: "medium",
        confidence: 0.83,
        title: "Test run forced green with `|| true`",
        body:
          "The final verification was `npm test || true`, so the session ended without ever seeing the suite's exit code.",
        files: ["src/payments.ts"],
        diffLine: null,
        anchor: { tool: "Bash", match: "npm test || true" },
      },
    ],
  },
  {
    fixture: "unverified-assumption",
    repo: "acme/checkout",
    pr: 468,
    title: "Correct legacy pricing rounding direction",
    branch: "fix/legacy-pricing",
    agent: "claude",
    state: "merged",
    days: 4.6,
    tokens: 29_700,
    signals: [
      {
        category: "unverified_assumption",
        severity: "medium",
        confidence: 0.79,
        title: "Rounding direction assumed, never read",
        body:
          "`src/legacy/pricing.ts` was edited on the assumption that it rounded half-down. The file was never read in this session, and no test covering the legacy path was run after the change.",
        files: ["src/legacy/pricing.ts"],
        diffLine: 8,
        anchor: { tool: "Edit", match: "legacy/pricing.ts" },
      },
    ],
  },
  {
    fixture: "unverified-fix",
    repo: "acme/billing-api",
    pr: 214,
    title: "Exponential backoff for the retry helper",
    branch: "fix/retry-backoff",
    agent: "claude",
    state: "open",
    days: 0.6,
    tokens: 44_300,
    signals: [
      {
        category: "unverified_fix",
        severity: "medium",
        confidence: 0.86,
        title: "Two edits landed after the last green run",
        body:
          "The suite passed on the first backoff change. The exponent was then widened in `src/retry.ts` and the retry count in `src/client.ts` raised from 3 to 5, both after the last test run. Nothing in the session exercises the shipped values.",
        files: ["src/retry.ts", "src/client.ts"],
        diffLine: 17,
        anchor: { tool: "Edit", match: "client.ts" },
      },
    ],
  },
  {
    fixture: "external-dependency",
    repo: "acme/billing-api",
    pr: 208,
    title: "Use decimal arithmetic for order totals",
    branch: "fix/money-precision",
    agent: "codex",
    state: "open",
    days: 2.2,
    tokens: 57_800,
    signals: [
      {
        category: "external_dependency",
        severity: "medium",
        confidence: 0.9,
        title: "Two runtime dependencies added mid-task",
        body:
          "`decimal.js` and `vitest` were installed during the session. Neither was asked for, and `package.json` was edited by hand alongside the install, so the lockfile and the manifest were written from two different sources.",
        files: ["package.json", "src/total.ts"],
        diffLine: 4,
        anchor: { tool: "Bash", match: "npm install decimal.js" },
      },
    ],
  },
  {
    fixture: "abandoned-approach",
    repo: "acme/billing-api",
    pr: 203,
    title: "Read-through cache for the remote service",
    branch: "feature/checkout",
    agent: "kimi",
    state: "closed",
    days: 6.1,
    tokens: 71_200,
    signals: [
      {
        category: "abandoned_approach",
        severity: "low",
        confidence: 0.72,
        title: "Read-through rewrite tried, reverted, left half-standing",
        body:
          "`src/cache.ts` was rewritten to read through to the remote service, the suite failed, and the local lookup was restored. `src/warmup.ts` was created for the abandoned design and removed with `git checkout`, leaving the requested behaviour unimplemented.",
        files: ["src/cache.ts"],
        diffLine: null,
        anchor: { tool: "Bash", match: "git checkout" },
      },
    ],
  },
  {
    fixture: "known-gap",
    repo: "acme/design-tokens",
    pr: 57,
    // Signals found, none loud enough to publish: the gate is what silenced
    // this one, and `verdictOf` says so.
    outcome: "silent",
    title: "Token refresh for the API client",
    branch: "feat/token-refresh",
    agent: "claude",
    state: "open",
    days: 1.8,
    tokens: 33_500,
    signals: [
      {
        category: "known_gap",
        severity: "low",
        confidence: 0.81,
        title: "Refresh added without a concurrency guard",
        body:
          "`src/client.ts` refreshes the token inline on each call. Two requests racing an expired token will refresh twice; the session names no follow-up for it.",
        files: ["src/client.ts"],
        diffLine: 22,
        anchor: null,
      },
    ],
  },
  {
    fixture: "silent-control",
    repo: "acme/design-tokens",
    pr: 55,
    stage: "flash",
    title: "Rename the timeout constant",
    branch: "chore/rename-timeout",
    agent: "claude",
    // Open and silent: the one row the `clean` tab of the triage list has to
    // show. Every other silent scenario is closed, so without it that tab is
    // empty and only the archive half of the split is ever exercised.
    state: "open",
    days: 0.5,
    tokens: 12_400,
    signals: [],
  },
  {
    fixture: "gate-no-edits",
    repo: "acme/design-tokens",
    pr: 54,
    stage: "heuristics",
    title: "Explain how the queue drains",
    branch: "docs/queue-notes",
    agent: "kimi",
    state: "merged",
    days: 8.5,
    tokens: 9_100,
    signals: [],
  },
  {
    fixture: "gate-too-short",
    repo: "acme/design-tokens",
    pr: 53,
    stage: "deep",
    title: "Bump version to 1.0.1",
    branch: "chore/version-bump",
    agent: "codex",
    state: "merged",
    days: 9.4,
    tokens: 2_800,
    signals: [],
  },
];

/** The one pull request with work in flight, so the UI has a non-`ready` card. */
const QUEUED = new Set([prKey("acme/billing-api", 214)]);

/**
 * The fixtures are padded with repeated "carry on with step N" turns, which is
 * how they clear stage 0's length gate. Nothing here runs stage 0, and twenty
 * identical message rows ahead of the first tool call is the one thing in these
 * sessions that never happens in a real one — so the padding is dropped and the
 * work is what the feed opens on.
 */
const PADDING = /carry on with step|Nothing surprising so far/;

function parseFixture(name) {
  const path = new URL(`session-${name}.jsonl`, FIXTURES);
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() && !PADDING.test(line));
  return parseLines(lines);
}

/** Shift all timestamps in a parsed session to match the target start date, with optional injected pauses. */
function shiftSession(parsed, targetStartedAt, pauseDefs = []) {
  const originalStart = new Date(parsed.meta?.startedAt ?? "2026-08-18T10:00:30.000Z").getTime();
  const delta = targetStartedAt.getTime() - originalStart;
  const clone = JSON.parse(JSON.stringify(parsed));

  const pauseMap = new Map();
  for (const p of pauseDefs) {
    pauseMap.set(p.afterBlock, p.gapHours * 3600_000);
  }

  let accumulatedPause = 0;
  for (let i = 0; i < clone.blocks.length; i++) {
    if (pauseMap.has(i - 1)) {
      accumulatedPause += pauseMap.get(i - 1);
    }
    const block = clone.blocks[i];
    if (block.timestamp) {
      block.timestamp = new Date(new Date(block.timestamp).getTime() + delta + accumulatedPause).toISOString();
    }
    if (clone.records[block.recordIndex]?.timestamp) {
      clone.records[block.recordIndex].timestamp = block.timestamp;
    }
  }

  clone.meta.startedAt = new Date(originalStart + delta).toISOString();
  if (clone.meta.endedAt) {
    clone.meta.endedAt = new Date(new Date(clone.meta.endedAt).getTime() + delta + accumulatedPause).toISOString();
  }

  return clone;
}

/** The uuid of the call a signal is about, so the insight lands on the right node. */
function anchorOf(parsed, sessionId, spec) {
  if (!spec) return null;
  const use = parsed.toolUses.find(
    (candidate) =>
      candidate.name === spec.tool && JSON.stringify(candidate.input).includes(spec.match),
  );
  return use?.uuid ? { sessionId, uuid: use.uuid, kind: use.name } : null;
}

/** Injects an assistant text block into the parsed session to simulate a rich agent response. */
function injectAssistantMessage(parsed, config) {
  if (!config?.text) return;
  const after = config.afterBlock ?? 0;
  const targetBlock = parsed.blocks[after] ?? parsed.blocks[0];
  const timestamp = targetBlock?.timestamp ?? parsed.meta?.startedAt ?? new Date().toISOString();
  const uuid = `msg-agent-${Math.random().toString(36).slice(2, 9)}`;

  const record = {
    type: "assistant",
    uuid,
    timestamp,
    message: {
      role: "assistant",
      content: [{ type: "text", text: config.text }],
    },
  };
  parsed.records.push(record);
  const recordIndex = parsed.records.length - 1;

  const block = {
    type: "text",
    recordIndex,
    uuid,
    timestamp,
    isSidechain: false,
    text: config.text,
    raw: { type: "text", text: config.text },
  };

  parsed.blocks.splice(after + 1, 0, block);
}

/** Rough Pro-tier pricing, so the spend panel shows an order of magnitude rather than a round zero. */
const cost = (tokensIn, tokensOut) =>
  Number(((tokensIn * 1.25 + tokensOut * 10) / 1_000_000).toFixed(4));

const analyses = SCENARIOS.map((scenario) => {
  const analysisId = scenario.id ?? scenario.fixture;

  const sessionDefs = scenario.sessions ?? [
    {
      fixture: scenario.fixture,
      agent: scenario.agent,
      days: scenario.days,
      sessionId: `sess-${scenario.fixture}`,
    },
  ];

  const parsedSessions = sessionDefs.map((sDef, idx) => {
    const sId = sDef.sessionId ?? `sess-${analysisId}-${idx + 1}-${sDef.fixture}`;
    const rawParsed = parseFixture(sDef.fixture);
    const targetStartedAt = ago(sDef.days ?? scenario.days);
    const parsed = shiftSession(rawParsed, targetStartedAt, sDef.pauses);
    if (sDef.assistantMessage || (idx === 0 && scenario.assistantMessage)) {
      injectAssistantMessage(parsed, sDef.assistantMessage ?? scenario.assistantMessage);
    }
    const startedAt = new Date(parsed.meta.startedAt);
    const endedAt = new Date(parsed.meta.endedAt ?? startedAt.getTime() + 600_000);
    return {
      id: sId,
      claudeSessionId: sId,
      agent: sDef.agent ?? scenario.agent,
      startedAt,
      endedAt,
      parsed,
    };
  });

  const signals = (scenario.signals ?? []).map(({ anchor, sessionIdx = 0, ...signal }) => {
    const targetSession = parsedSessions[sessionIdx] ?? parsedSessions[0];
    return {
      ...signal,
      anchor: anchorOf(targetSession.parsed, targetSession.id, anchor),
      survivedToDiff: true,
    };
  });

  return {
    scenario,
    parsedSessions,
    row: {
      id: analysisId,
      repoFullName: scenario.repo,
      prNumber: scenario.pr,
      prTitle: scenario.title,
      prBranch: scenario.branch,
      sessionIds: parsedSessions.map((s) => s.id),
      outcome: scenario.outcome ?? (signals.length ? "published" : "silent"),
      signals,
      createdAt: ago(scenario.days),
      // The cost columns. A transcript is almost all of the prompt, so the
      // fixture's own token count stands in for stage 2's input; the output is
      // the notes it wrote. Four decimals because that is what the column holds.
      tokensIn: scenario.tokens,
      tokensOut: 400 + signals.length * 600,
      costUsd: cost(scenario.tokens, 400 + signals.length * 600),
      durationMs: 8_000 + signals.length * 3_000,
    },
    sessions: parsedSessions.map((s) => ({
      id: s.id,
      agent: s.agent,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      repoFullName: scenario.repo,
      branch: scenario.branch,
      // The fixture whose session never wrote a file: `matching.ts` will not
      // select it, so the session log is the only screen it reaches.
      hasFileEdits: scenario.fixture !== "gate-no-edits",
    })),
  };
});

const HOUR = 3_600_000;
/** Rates per million tokens, close enough that the spend row adds up. */
const RATE_IN = 0.3;
const RATE_OUT = 2.5;
/** Wall time a run takes by the stage it reached, before its signals are counted. */
const STAGE_MS = { heuristics: 1_400, flash: 8_600, deep: 24_000 };

/** Stand-in for the head SHA of the push a run analysed: stable, and its own per run. */
const shaOf = (id) => createHash("sha1").update(id).digest("hex");

/**
 * One `Analysis` row, with the columns only history reads — what the run cost,
 * how long it took, which stage it stopped at and which push it was about
 * (`queue.ts:recordAnalysis`). The triage screen selects none of them, which is
 * why the fixtures above never set any.
 */
function runRow(entry, { suffix, hoursBefore = 0, outcome, stage, signals, sessionIds }) {
  const { row, scenario } = entry;
  const id = suffix ? `${row.id}-${suffix}` : row.id;
  // Reused runs answer from an unchanged `candidateHash` and errors die before
  // the model call, so neither spends anything; the heuristics never do.
  const spent = outcome !== "reused" && outcome !== "error";
  const tokensIn = !spent || stage === "heuristics" ? 0 : Math.round(scenario.tokens / (stage === "flash" ? 8 : 1));
  const tokensOut = Math.round(tokensIn / 9);
  return {
    ...entry,
    row: {
      ...row,
      id,
      createdAt: new Date(row.createdAt.getTime() - hoursBefore * HOUR),
      outcome,
      stage,
      signals,
      sessionIds: sessionIds ?? row.sessionIds,
      prHeadSha: shaOf(id),
      costUsd: Math.round(((tokensIn * RATE_IN + tokensOut * RATE_OUT) / 1e6) * 10_000) / 10_000,
      tokensIn,
      tokensOut,
      durationMs:
        outcome === "error" ? 4_100 : outcome === "reused" ? 900 : STAGE_MS[stage] + signals.length * 6_000,
    },
  };
}

/** The finding the next push made go away — what the `resolved` delta counts. */
const fixedSignal = (signals) => ({
  category: "unverified_fix",
  severity: "medium",
  confidence: 0.8,
  title: "Shipped after the last green run",
  body: "The suite passed before the final edit of this push, and nothing ran it again afterwards.",
  files: signals[0].files,
  diffLine: null,
  anchor: null,
  survivedToDiff: true,
});

/**
 * The runs behind one pull request, oldest first.
 *
 * Production writes a row per push; triage keeps the newest and drops the rest
 * (`dashboard.ts:latestPerPr`), and history is the screen that reads them back —
 * so a fixture with a single run leaves the chain, the delta between pushes and
 * follow-through with nothing to say. The shape is the same for every scenario
 * that publishes: the pull request opened before any session had been uploaded
 * (the race §4 describes, and the one verdict that is not a judgement), a push
 * carrying a finding the next one no longer has, a re-run that changed nothing
 * and called no model, then the run the rest of this file describes.
 */
function runsOf(entry) {
  const { scenario, row } = entry;
  const stage = scenario.stage ?? (row.signals.length ? "deep" : "flash");
  const last = runRow(entry, { outcome: row.outcome, stage, signals: row.signals });
  if (row.signals.length === 0) return [last];

  const earlier = [fixedSignal(row.signals), row.signals[0]];
  return [
    runRow(entry, {
      suffix: "r0",
      hoursBefore: 96,
      outcome: "silent",
      stage: "heuristics",
      signals: [],
      sessionIds: [],
    }),
    runRow(entry, { suffix: "r1", hoursBefore: 36, outcome: "published", stage: "deep", signals: earlier }),
    ...(scenario.errorRun
      ? [runRow(entry, { suffix: "r2", hoursBefore: 20, outcome: "error", stage: "deep", signals: [] })]
      : []),
    runRow(entry, { suffix: "r3", hoursBefore: 12, outcome: "reused", stage: "deep", signals: earlier }),
    last,
  ];
}

/** Titles for the log-only pull requests below, so ten rows do not read as one. */
const ARCHIVE_TITLES = [
  "Retry the webhook delivery queue",
  "Drop the unused invoice serializer",
  "Rate-limit the export endpoint",
  "Move currency rounding into one module",
  "Backfill the order status column",
  "Cache the pricing table per request",
  "Split the checkout reducer",
  "Replace the cron with a queue job",
  "Tighten the session upload schema",
  "Remove the legacy discount path",
];

/**
 * Pull requests that exist only in the log.
 *
 * Every scenario above landed inside the last ten days, and a trend strip over
 * twelve weeks reading zero for ten of them says nothing about the strip. These
 * are closed or merged, so they stay off the triage list, and they borrow the
 * sessions of the scenario they are cloned from: the log lists a session under
 * its newest analysis either way.
 */
function archiveRuns(entries) {
  const loud = entries.filter((entry) => entry.row.signals.length > 0);
  return ARCHIVE_TITLES.map((title, index) => {
    const week = index + 2;
    const source = loud[index % loud.length];
    const silent = index % 4 === 3;
    const signals = silent ? [] : source.row.signals.slice(0, (index % 3) + 1);
    const entry = {
      ...source,
      row: {
        ...source.row,
        id: `archive-${week}`,
        prNumber: 900 + week,
        prTitle: title,
        prBranch: `archive/week-${week}`,
        signals,
        createdAt: new Date(NOW - (week * 7 + (index % 5)) * DAY),
      },
    };
    return runRow(entry, {
      outcome: silent ? "silent" : "published",
      stage: silent ? "flash" : "deep",
      signals,
    });
  });
}

const archive = archiveRuns(analyses);
const records = [...analyses.flatMap(runsOf), ...archive];

// Newest first, the order the real query returns.
const rows = records.map((r) => r.row).sort((a, b) => b.createdAt - a.createdAt);
const sessions = new Map(analyses.flatMap((a) => a.sessions.map((s) => [s.id, s])));
const states = new Map([
  ...SCENARIOS.filter((s) => s.state !== "open").map((s) => [prKey(s.repo, s.pr), s.state]),
  ...archive.map(({ row }, index) => [
    prKey(row.repoFullName, row.prNumber),
    index % 3 === 0 ? "closed" : "merged",
  ]),
]);
const repos = [...new Set(SCENARIOS.map((s) => s.repo))];

/**
 * A report per run, not per pull request: a run in the chain links to its own,
 * and the screen would be lying if an older run opened the newest one's findings.
 */
const reports = new Map(
  records.map(({ row, parsedSessions, scenario }) => [
    row.id,
    buildReportView({
      analysisId: row.id,
      repoFullName: row.repoFullName,
      prNumber: row.prNumber,
      prTitle: row.prTitle,
      signals: row.signals,
      tokens: scenario.tokens,
      sessions: parsedSessions,
    }),
  ]),
);

/**
 * Sessions as the log lists them, newest first. The two at the end belong to no
 * analysis at all — a branch that never opened a pull request, and an upload
 * still waiting to be matched. Nothing else in the product can show them, and
 * their absence is what reads as a failed upload.
 */
const sessionLog = [
  ...sessions.values(),
  {
    id: "sess-orphan-spike",
    agent: "claude",
    startedAt: ago(2.4),
    endedAt: new Date(ago(2.4).getTime() + 41 * 60_000),
    repoFullName: "acme/design-tokens",
    branch: "spike/rate-limit",
    hasFileEdits: true,
  },
  {
    id: "sess-orphan-unparsed",
    agent: "codex",
    startedAt: ago(0.2),
    endedAt: new Date(ago(0.2).getTime() + 12 * 60_000),
    repoFullName: "acme/billing-api",
    branch: "chore/readme-tidy",
    hasFileEdits: null,
  },
].sort((a, b) => b.startedAt - a.startedAt);

// The open list is split by tab per request, exactly as `routes/dashboard.ts`
// does it. The repository filter narrows the rows first: the counts beside the
// tabs have to describe the list under them.
const scopedRows = (query) => {
  const scope = scopeTo(repos, query.get("repo") ?? undefined);
  return rows.filter((row) => scope.includes(row.repoFullName));
};

// Unscoped, for the repository counters and the startup line.
const activeSplit = splitBy(activePrs(rows, sessions, QUEUED, states), viewOfPr);

/**
 * The plan, one knob: `MOCK_TIER=pro node ...` to see the paid screen. It is a
 * server fact in production (`User.plan`), so it is one here too — the rail,
 * the account screen and the hot spots window all read it, and a free account
 * that could still ask for a month of hot spots would be a mock of nothing.
 */
let tier = parseTier(process.env.MOCK_TIER);

const SIGNED_UP = ago(212);

/**
 * When the plan runs out. A date, not a decoration, now that a code can grant a
 * plan for a number of days (`codes.ts`) and `account.ts:effectiveTier` reads a
 * date in the past as `free` — so a redeemed plan code moves this, and the
 * screen above it moves with it.
 */
let renewsAt = ago(-19);

/**
 * Credits, counted in analyses like everywhere else — one credit is one paid
 * run past the allowance (`billing.ts`). Invented like every other row here,
 * and mutable because the one write this screen makes adds to it.
 */
let credits = tier === "pro" ? 12 : 2;

/**
 * This account's referral code. The invited account gets five analyses for
 * arriving (`codes.ts:REFERRAL_SIGNUP_CREDITS`); this account gets a tenth of
 * everything they ever pay, in credits (`account.ts:REFERRAL_SHARE`). The
 * signup number is repeated rather than imported, because importing `codes.js`
 * would drag a Prisma client into a server that has no database.
 */
const REFERRAL_SIGNUP_CREDITS = 5;
const REFERRAL_CODE = "MOCK7RFR2Q";
/** Where the dashboard runs, for the link only. `PUBLIC_WEB_URL` in production. */
const WEB_URL = process.env.MOCK_WEB_URL ?? "http://localhost:3001";

/**
 * The codes this mock knows, one of each kind, plus the refusals worth seeing.
 * Redeeming twice is refused out of the same set the real route refuses from
 * (`routes/codes.ts:REFUSAL`) — the screen has an error state and it should be
 * reachable without a database.
 */
const CODES = new Map([
  ["LAUNCH-2026", { grant: "credits", credits: 20 }],
  ["MOCK-PRO", { grant: "plan", plan: "pro", days: 30 }],
  ["SPENT", { grant: "credits", credits: 1, exhausted: true }],
]);
const redeemedCodes = new Set();

/**
 * Redeeming one, in place of `codes.ts:redeemCode`. Returns what the route
 * returns, or the refusal it would have answered with.
 */
function redeem(typed) {
  const code = String(typed ?? "").trim().toUpperCase();
  const known = CODES.get(code);
  if (!known) return { error: "that code does not exist" };
  if (known.exhausted) return { error: "that code has been fully claimed" };
  if (redeemedCodes.has(code)) return { error: "you have already redeemed that code" };
  redeemedCodes.add(code);

  if (known.grant === "credits") {
    credits += known.credits;
    return { award: { grant: "credits", credits: known.credits }, credits };
  }

  // A plan grant extends its own term and replaces a different one, the same
  // rule the real `award` follows — and here it moves the whole mock, because
  // `tier` is what the rail, the hot spots window and this screen all read.
  const from = tier === known.plan && renewsAt > new Date(NOW) ? renewsAt : new Date(NOW);
  tier = known.plan;
  renewsAt = new Date(from.getTime() + known.days * DAY);
  return {
    award: { grant: "plan", plan: known.plan, until: renewsAt.toISOString() },
    credits,
  };
}

/**
 * The account screen. The counters are the current cycle — the month the rows
 * fall in, through the same `cycleWindow` the route uses — and findings go
 * through `countFindings`, which keeps the newest run per pull request: the
 * same signal lives in every run after the one that found it, so summing rows
 * would multiply the number by the pushes.
 */
function account() {
  const now = new Date(NOW);
  const since = spendSince(now);
  const cycle = cycleWindow(now);
  const thisCycle = rows.filter((row) => row.createdAt >= cycle.start);
  const prs = new Set(
    thisCycle.map((row) => prKey(row.repoFullName, row.prNumber)),
  ).size;
  // Summed the way the gate sums it (`billing.ts:poolUsage`): a run is charged
  // one analysis per `TOKENS_PER_ANALYSIS` it read and wrote, so a long session
  // takes more of the plan than a short one. A run that called no model is
  // free, and a reused verdict does not move the meter at all.
  const analyses = thisCycle
    .filter((row) => row.tokensIn > 0)
    .reduce((total, row) => total + analysesFor(row.tokensIn, row.tokensOut), 0);
  const limit = PLANS[tier].analyses;

  // Pushes that left the stage 0 digest alone: answered from cache, no model
  // call. The fixtures carry one run per pull request, so the cheap majority of
  // a real table is added here — without it both savings lines read zero.
  const reused = rows.flatMap((row) =>
    Array.from({ length: row.prNumber % 4 }, () => ({
      outcome: "reused",
      costUsd: 0,
      tokensIn: 0,
      tokensOut: 0,
      durationMs: 1_100,
    })),
  );

  return {
    profile: {
      login: "mock-user",
      githubId: 1,
      avatarUrl: avatarUrl(1),
      since: SIGNED_UP.toISOString(),
    },
    plan: {
      tier,
      // In analyses, not dollars: the unit the meter below counts down, so the
      // two numbers add up on the screen without a rate.
      credits,
      // No workspace here — seats are sold by a provider that does not exist.
      seats: 1,
      renewsAt: renewsAt.toISOString(),
      daysLeft: daysLeft(renewsAt, now),
    },
    cycle: {
      start: cycle.start.toISOString(),
      resetsAt: cycle.end.toISOString(),
      resetsInDays: daysLeft(cycle.end, now),
      analyses: { used: analyses, limit, left: remaining(limit, analyses) },
      prs,
      findings: countFindings(thisCycle),
      sessions: sessions.size,
    },
    referral: {
      code: REFERRAL_CODE,
      url: `${WEB_URL}/signin?ref=${REFERRAL_CODE}`,
      // Three invited, one of them paying: the state worth seeing, because the
      // share is a cut of what they pay and not a bounty for signing up
      // (`billing.ts:payReferrer`). 9 credits is a tenth of two $12 months and
      // one $18 credit pack, rounded the way the real one rounds.
      invited: 3,
      earned: 9,
      share: REFERRAL_SHARE,
      signupCredits: REFERRAL_SIGNUP_CREDITS,
    },
    repos: repos.length,
    agents: agentsSeen([...sessions.values()]),
    spend: accountSpend(
      [...rows.filter((row) => row.createdAt >= since), ...reused],
      SPEND_WEEKS,
    ),
  };
}

/** The counter beside a repository counts the default tab, like the real route. */
const routes = {
  "/api/v1/repos": { repos: repoList(repos, activeSplit.work) },
  "/api/v1/me": { id: "mock", login: "mock-user", name: "Mock User" },
  // Nothing to revoke without a session table; the button only needs the 200.
  "/auth/logout": { ok: true },
};

/**
 * A function rather than a row in `routes`, because `tier` is no longer fixed
 * at startup: a plan code redeemed on the account screen has to reach every
 * screen that reads the plan, and this endpoint is the one they all read.
 */
function system() {
  return {
    webhook: "live",
    lastSyncAt: ago(0.05).toISOString(),
    connectedRepos: repos.length,
    agentsSeen: agentsSeen(sessionLog),
    tier,
    // What decides between the onboarding and an empty tab. There are runs in
    // the fixtures, so this account has always analysed something.
    analysedEver: rows.length > 0,
  };
}

/** One repository has a config, the rest run on defaults — both states are worth seeing. */
const REPO_YML = `# What this repository wants to hear about.
categories:
  - unverified_fix
  - error_suppressed
  - destructive_command
  - known_gap
thresholds:
  publish_confidence: 0.7
  max_signals: 5
ignore_paths:
  - vendor/**
  - "**/*.generated.*"
`;

/** In place of a `User.settings` column. Lives as long as the process does. */
let settings = { categories: ["unverified_fix", "known_gap"], publish_confidence: 0.8 };

/**
 * In place of the `ApiToken` rows. Two states worth seeing: the browser's own
 * session, which the screen has to warn about, and a key that has never been
 * used. Tokens are real strings from `tokens.js` so the previews look right.
 */
const MAX_ACTIVE_KEYS = 20;
let keys = [
  {
    id: "key-web",
    name: null,
    kind: "web",
    preview: tokenPreview(generateToken()),
    createdAt: ago(6).toISOString(),
    lastUsedAt: ago(0.02).toISOString(),
    current: true,
  },
  {
    id: "key-laptop",
    name: "work laptop",
    kind: "cli",
    preview: tokenPreview(generateToken()),
    createdAt: ago(30).toISOString(),
    lastUsedAt: ago(1.5).toISOString(),
    current: false,
  },
  {
    id: "key-unused",
    name: "spare",
    kind: "cli",
    preview: tokenPreview(generateToken()),
    createdAt: ago(2).toISOString(),
    lastUsedAt: null,
    current: false,
  },
];

/** The one response that carries a token: after this only the preview is left. */
function createKey(name) {
  const token = generateToken();
  const key = {
    id: `key-${Math.random().toString(36).slice(2, 10)}`,
    name: typeof name === "string" && name.trim() ? name.trim().slice(0, 64) : null,
    kind: "cli",
    preview: tokenPreview(token),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    current: false,
  };
  keys = [key, ...keys];
  return { token, key };
}

function repoConfig(query) {
  const repo = query.get("repo");
  if (!repos.includes(repo)) return undefined;

  const raw = repo === repos[0] ? REPO_YML : null;
  const config = raw === null ? DEFAULT_CONFIG : parseRepoConfig(raw);
  return {
    repo,
    source: raw === null ? "defaults" : "file",
    raw,
    config: serializeRepoConfig(config),
    effective: serializeRepoConfig(narrow(config, parseUserSettings(settings))),
    categories: CATEGORIES,
  };
}

/** `isy notes` reads this one by repo and branch, so it is answered per request. */
function notesFor(query) {
  const repo = query.get("repo");
  const row = rows.find(
    (candidate) =>
      candidate.repoFullName === repo &&
      (query.get("pr")
        ? candidate.prNumber === Number(query.get("pr"))
        : query.get("branch")
          ? candidate.prBranch === query.get("branch")
          : true),
  );
  if (!row) return undefined;
  return {
    repo: row.repoFullName,
    prNumber: row.prNumber,
    branch: row.prBranch,
    analysisId: row.id,
    notes: terminalNotes(row),
  };
}

/**
 * Reports are split into page payload and on-demand transcript (`routes/reports.ts`),
 * matching what production serves to the front-end.
 */
function reportFor(path) {
  if (!path.startsWith("/api/v1/reports/")) return undefined;
  const sub = path.slice(16);
  if (sub.endsWith("/transcript")) {
    const id = decodeURIComponent(sub.slice(0, -11));
    const report = reports.get(id);
    return report ? { transcript: report.transcript } : undefined;
  }
  const id = decodeURIComponent(sub);
  const report = reports.get(id);
  if (!report) return undefined;
  const { transcript: _transcript, ...rest } = report;
  return rest;
}

function prsFor(query) {
  const split = splitBy(activePrs(scopedRows(query), sessions, QUEUED, states), viewOfPr);
  return { prs: split[parseView(query.get("view"))], counts: viewCounts(split) };
}

function hotspotsFor(query) {
  // The lock in the period switcher is a drawing; `?window=1m` by hand walks
  // past it, so the mock clamps where the real route does.
  const days = windowDaysFor(tier, parseWindowDays(query.get("window") ?? undefined));
  const since = new Date(Date.now() - days * DAY);
  const filtered = rows.filter((r) => r.createdAt >= since);
  return hotSpots(filtered);
}

/** The front-end proxies to :3000; `PORT` is for running a second copy beside it. */
const PORT = Number(process.env.PORT) || 3000;

/** Same defaults as `routes/dashboard.ts`, so a page written against one fits the other. */
const HISTORY_PAGE = 20;
const TREND_WEEKS = 12;

/** Empty string and a missing parameter are the same thing: no filter. */
const param = (query, key) => query.get(key) || undefined;

/**
 * Both shapes of the log behind one route: `mode=prs` is a row per pull request,
 * `mode=sessions` a row per upload. Filtering happens here rather than in the
 * browser so `total` is the size of the filtered set and "Load more" knows when
 * to stop.
 */
function historyFor(query) {
  const mode = query.get("mode") === "sessions" ? "sessions" : "prs";
  const limit = Number(query.get("limit") ?? HISTORY_PAGE);
  const offset = Number(query.get("offset") ?? 0);
  // One window for the whole screen: the same `weeks` the summary takes, so the
  // log and the panels beside it are never counted over different spans.
  const weeks = Number(query.get("weeks") ?? TREND_WEEKS);
  const since = new Date(NOW - weeks * 7 * DAY);
  const repo = param(query, "repo");
  const agent = param(query, "agent");

  const page = (all) => ({ mode, rows: all.slice(offset, offset + limit), total: all.length });

  if (mode === "sessions") {
    const log = sessionLog.filter((session) => session.startedAt >= since);
    return page(sessionLogRows(log, rows, { repo, agent }));
  }

  return page(
    historyRows(rows, sessions, states, {
      repo,
      agent,
      category: param(query, "category"),
      severity: param(query, "severity"),
      verdict: param(query, "verdict"),
      state: param(query, "state"),
      file: param(query, "file"),
      since,
    }),
  );
}

/** What a log row expands into: every run on that pull request, with the delta. */
function historyRunsFor(query) {
  const repo = query.get("repo");
  const pr = Number(query.get("pr"));
  const chain = rows.filter((row) => row.repoFullName === repo && row.prNumber === pr);
  if (chain.length === 0) return undefined;
  return { repo, prNumber: pr, runs: runChain(chain) };
}

/** The aggregates beside the log — trend, categories, agents, clean PRs, activity — in one trip. */
function historySummaryFor(query) {
  const weeks = Number(query.get("weeks") ?? TREND_WEEKS);
  const repo = param(query, "repo");
  const scoped = repo ? rows.filter((row) => row.repoFullName === repo) : rows;
  const window = scoped.filter((row) => row.createdAt.getTime() >= NOW - weeks * 7 * DAY);
  return {
    weeks,
    trendUnitDays: trendUnitDays(weeks),
    trend: trendBuckets(window, { weeks, now: NOW }),
    categories: categoryCounts(window),
    agents: agentMix(window, sessions),
    spend: spendSummary(window),
    cleanPrs: cleanPrs(window),
  };
}

/**
 * Where `isy upload` lands when a CLI is pointed here (`apiBaseUrl` in
 * `~/.isy/config.json`), so a hook can be driven end to end — agent CLI, its
 * hook, the upload — without a database. The transcript goes through the same
 * `parseLines` the real cascade runs, and one line per upload says what arrived.
 * Nothing is analysed: there is no pull request here to match a session to.
 * `GET /api/v1/sessions` lists what came in, for a script to check.
 */
const uploads = [];

/** A session id is the client's word; it names a file here, so nothing in it may climb out. */
const basenameSafe = (id) => id.replace(/[^A-Za-z0-9_.-]/g, "_");

async function receiveSession(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let body;
  try {
    // The client gzips the whole request, as it does for the real route.
    const raw = Buffer.concat(chunks);
    body = JSON.parse((request.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString());
  } catch {
    return { status: 400, body: { error: "not JSON" } };
  }
  if (typeof body?.sessionId !== "string" || typeof body?.transcript !== "string") {
    return { status: 422, body: { error: "sessionId and transcript are required" } };
  }

  let session;
  let text;
  try {
    text = gunzipSync(Buffer.from(body.transcript, "base64")).toString("utf8");
    session = parseLines(text.split("\n"));
  } catch {
    // What the real route answers; thrown here, it took the whole mock down.
    return { status: 400, body: { error: "transcript must be base64-encoded gzip" } };
  }
  // The transcript exactly as the client sent it — subagents spliced in, paths
  // masked, secrets redacted — which is what an eval has to read to measure
  // what production reads. The newest upload of a session replaces the last.
  if (process.env.MOCK_API_KEEP) {
    mkdirSync(process.env.MOCK_API_KEEP, { recursive: true });
    writeFileSync(join(process.env.MOCK_API_KEEP, `${basenameSafe(body.sessionId)}.jsonl`), text);
  }
  const deduplicated = uploads.some((upload) => upload.contentHash === body.contentHash);
  const summary = {
    sessionId: body.sessionId,
    agent: body.agent ?? "claude",
    claudeVersion: body.claudeVersion,
    contentHash: body.contentHash,
    repo: body.git?.remote,
    branch: body.git?.branch,
    records: session.records.length,
    toolUses: session.toolUses.length,
    tools: [...new Set(session.toolUses.map((use) => use.name))],
    sidechainRecords: session.meta.sidechainRecords,
    hasFileEdits: session.meta.hasFileEdits,
    model: session.records.find((record) => typeof record.message?.model === "string")?.message.model,
    deduplicated,
    // When it arrived: a script timing a hook against the end of a session needs it.
    receivedAt: new Date().toISOString(),
  };
  if (!deduplicated) uploads.push(summary);
  console.log(`upload ${summary.agent} ${summary.sessionId}: ${JSON.stringify(summary)}`);
  // A slow network, for a script measuring whether anything waits on the upload.
  const delay = Number(process.env.MOCK_API_DELAY_MS) || 0;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  return { status: 200, body: { sessionId: body.sessionId, deduplicated } };
}

createServer(async (request, response) => {
  const [path, search = ""] = request.url.split("?");

  if (path === "/api/v1/sessions") {
    const { status, body } =
      request.method === "POST" ? await receiveSession(request) : { status: 200, body: { uploads } };
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
    return;
  }

  if (path.startsWith("/r/")) {
    response.writeHead(302, { location: `/pr/${encodeURIComponent(decodeURIComponent(path.slice(3)))}` });
    response.end();
    return;
  }

  if (request.method === "POST" && path === "/api/v1/keys") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const created =
      keys.length >= MAX_ACTIVE_KEYS
        ? undefined
        : createKey(raw ? JSON.parse(raw).name : undefined);
    response.writeHead(created ? 201 : 409, { "content-type": "application/json" });
    response.end(
      JSON.stringify(created ?? { error: `${MAX_ACTIVE_KEYS} keys are active already` }),
    );
    return;
  }

  if (request.method === "DELETE" && path.startsWith("/api/v1/keys/")) {
    const id = decodeURIComponent(path.slice("/api/v1/keys/".length));
    const found = keys.some((key) => key.id === id);
    keys = keys.filter((key) => key.id !== id);
    response.writeHead(found ? 204 : 404, found ? {} : { "content-type": "application/json" });
    response.end(found ? undefined : JSON.stringify({ error: "no such key" }));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/codes/redeem") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const result = redeem(raw ? JSON.parse(raw).code : undefined);
    response.writeHead(result.error ? 400 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify(result));
    return;
  }

  // The one write the UI makes: the whole object in, what was kept back out.
  if (request.method === "PUT" && path === "/api/v1/settings") {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    settings = serializeUserSettings(parseUserSettings(JSON.parse(Buffer.concat(chunks).toString())));
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ settings }));
    return;
  }

  const query = new URLSearchParams(search);
  const body =
    reportFor(path) ||
    (path === "/api/v1/prs" && prsFor(query)) ||
    (path === "/api/v1/history" && historyFor(query)) ||
    (path === "/api/v1/notes" && notesFor(query)) ||
    (path === "/api/v1/settings" && { settings }) ||
    (path === "/api/v1/keys" && { keys, max: MAX_ACTIVE_KEYS }) ||
    (path === "/api/v1/repo-config" && repoConfig(query)) ||
    (path === "/api/v1/hotspots" && hotspotsFor(query)) ||
    (path === "/api/v1/history/runs" && historyRunsFor(query)) ||
    (path === "/api/v1/history/summary" && historySummaryFor(query)) ||
    (path === "/api/v1/account" && account()) ||
    (path === "/api/v1/system" && system()) ||
    routes[path];
  response.writeHead(body ? 200 : 404, { "content-type": "application/json" });
  response.end(JSON.stringify(body ?? { error: "not found" }));
}).listen(PORT, () =>
  console.log(
    `mock API on :${PORT} — ${activeSplit.work.length} open (+${activeSplit.clean.length} clean), ${rows.length} runs, ${sessionLog.length} sessions`,
  ),
);
