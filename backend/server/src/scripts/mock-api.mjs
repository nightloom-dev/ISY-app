// Fake API for front-end work: serves the endpoints the UI reads, with no
// Postgres, no OAuth and no GitHub. Everything below the fixtures is real code —
// transcripts go through `buildReportView` and the dashboard aggregates through
// `dashboard.js`, the same functions the live routes call, so the shapes here
// cannot drift from production. Only the rows are invented.
// Run `npm run build` first, then `node backend/server/src/scripts/mock-api.mjs`.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { parseLines } from "isy/parser";
import { buildReportView } from "../../dist/report-view.js";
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
  archivedPrs,
  hotSpots,
  logbookRows,
  parseView,
  parseWindowDays,
  prKey,
  repoList,
  scopeTo,
  splitBy,
  terminalNotes,
  viewCounts,
  viewOfPr,
  viewOfRow,
} from "../../dist/dashboard.js";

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
    row: {
      id: analysisId,
      repoFullName: scenario.repo,
      prNumber: scenario.pr,
      prTitle: scenario.title,
      prBranch: scenario.branch,
      sessionIds: parsedSessions.map((s) => s.id),
      outcome: signals.length ? "published" : "silent",
      signals,
      createdAt: ago(scenario.days),
    },
    sessions: parsedSessions.map((s) => ({
      id: s.id,
      agent: s.agent,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
    })),
    report: buildReportView({
      analysisId,
      repoFullName: scenario.repo,
      prNumber: scenario.pr,
      prTitle: scenario.title,
      signals,
      tokens: scenario.tokens,
      sessions: parsedSessions,
    }),
  };
});

// Newest first, the order the real query returns.
const rows = analyses.map((a) => a.row).sort((a, b) => b.createdAt - a.createdAt);
const sessions = new Map(analyses.flatMap((a) => a.sessions.map((s) => [s.id, s])));
const states = new Map(
  SCENARIOS.filter((s) => s.state !== "open").map((s) => [prKey(s.repo, s.pr), s.state]),
);
const repos = [...new Set(SCENARIOS.map((s) => s.repo))];
const reports = new Map(analyses.map((a) => [a.row.id, a.report]));

// Both lists are split by tab per request, exactly as `routes/dashboard.ts`
// does it: the archive is paged, so filtering after the slice would leave
// `total` counting rows the reader never sees. The repository filter narrows
// the rows first, for the same reason — the counts beside the tabs have to
// describe the list under them.
const scopedRows = (query) => {
  const scope = scopeTo(repos, query.get("repo") ?? undefined);
  return rows.filter((row) => scope.includes(row.repoFullName));
};

// Unscoped, for the repository counters and the startup line.
const activeSplit = splitBy(activePrs(rows, sessions, QUEUED, states), viewOfPr);
const archivedSplit = splitBy(archivedPrs(rows, states), viewOfRow);

/** The counter beside a repository counts the default tab, like the real route. */
const routes = {
  "/api/v1/repos": { repos: repoList(repos, activeSplit.work) },
  "/api/v1/system": {
    webhook: "live",
    lastSyncAt: ago(0.05).toISOString(),
    connectedRepos: repos.length,
    agentsSeen: agentsSeen([...sessions.values()]),
  },
  "/api/v1/me": { id: "mock", login: "mock-user", name: "Mock User" },
};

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

/** Paged like the real route: the tab is applied first, then the slice. */
function historyFor(query) {
  const split = splitBy(archivedPrs(scopedRows(query), states), viewOfRow);
  const tab = split[parseView(query.get("view"))];
  const offset = Number(query.get("offset")) || 0;
  const limit = Number(query.get("limit")) || 20;
  const page = tab.slice(offset, offset + limit);
  return {
    rows: logbookRows(page, sessions, states),
    total: tab.length,
    counts: viewCounts(split),
  };
}

function hotspotsFor(query) {
  const days = parseWindowDays(query.get("window") || "week");
  const since = new Date(Date.now() - days * DAY);
  const filtered = rows.filter((r) => r.createdAt >= since);
  return hotSpots(filtered);
}

createServer(async (request, response) => {
  const [path, search = ""] = request.url.split("?");

  if (path.startsWith("/r/")) {
    response.writeHead(302, { location: `/pr/${encodeURIComponent(decodeURIComponent(path.slice(3)))}` });
    response.end();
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
    (path === "/api/v1/repo-config" && repoConfig(query)) ||
    (path === "/api/v1/hotspots" && hotspotsFor(query)) ||
    routes[path];
  response.writeHead(body ? 200 : 404, { "content-type": "application/json" });
  response.end(JSON.stringify(body ?? { error: "not found" }));
}).listen(3000, () =>
  console.log(
    `mock API on :3000 — ${activeSplit.work.length} open (+${activeSplit.clean.length} clean), ${archivedSplit.work.length} archived (+${archivedSplit.clean.length} clean), reports: ${[...reports.keys()].join(", ")}`,
  ),
);
