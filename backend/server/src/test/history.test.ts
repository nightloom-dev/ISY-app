import assert from "node:assert/strict";
import { test } from "node:test";
import { prKey } from "../dashboard.js";
import type { AnalysisRow, SessionLogSource, SessionRow } from "../dashboard.js";
import {
  followThrough,
  historyRows,
  latestRunPerPr,
  runChain,
  sessionLogRows,
  spendSummary,
  trendBuckets,
  verdictOf,
} from "../history.js";
import type { Signal } from "../stage2.js";
import type { PrState } from "../webhooks.js";

function signal(severity: string, title: string, category = "unverified_assumption"): Signal {
  return { severity, category, title, files: [`src/${title}.ts`] } as unknown as Signal;
}

function analysis(overrides: Partial<AnalysisRow> = {}): AnalysisRow {
  return {
    id: "an1",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: "Rate limiter",
    prBranch: "feat/limiter",
    prHeadSha: "a3f91c2",
    sessionIds: ["s1"],
    stage: "pro",
    outcome: "published",
    signals: [],
    costUsd: 0,
    durationMs: 1000,
    tokensIn: 0,
    tokensOut: 0,
    createdAt: new Date("2026-08-22T09:00:00.000Z"),
    ...overrides,
  };
}

function session(overrides: Partial<SessionRow> = {}): SessionRow {
  return {
    id: "s1",
    agent: "claude",
    startedAt: new Date("2026-08-22T09:00:00.000Z"),
    endedAt: new Date("2026-08-22T09:04:12.000Z"),
    ...overrides,
  };
}

test("the verdict names why a run said nothing, without a column to store it", () => {
  assert.equal(verdictOf(analysis()), "published");
  assert.equal(verdictOf(analysis({ outcome: "reused" })), "reused");
  assert.equal(verdictOf(analysis({ outcome: "error" })), "error");

  // Stage 0 stopped it: with no session at all, or with no candidate in one.
  const heuristics = { outcome: "silent", stage: "heuristics" } as const;
  assert.equal(verdictOf(analysis({ ...heuristics, sessionIds: [] })), "no_sessions");
  assert.equal(verdictOf(analysis({ ...heuristics })), "no_candidates");

  assert.equal(verdictOf(analysis({ outcome: "silent", stage: "flash" })), "triage_declined");

  // The deep stage ran, so only the gate can have silenced it — and whether it
  // had anything to silence is the difference between the last two verdicts.
  assert.equal(
    verdictOf(analysis({ outcome: "silent", signals: [signal("low", "a")] })),
    "below_threshold",
  );
  assert.equal(verdictOf(analysis({ outcome: "silent" })), "nothing_found");
});

test("history keeps a failed run visible unless the pull request has a real one", () => {
  const rows = [
    analysis({ id: "failed", outcome: "error", createdAt: new Date("2026-08-22T12:00:00Z") }),
    analysis({ id: "good", createdAt: new Date("2026-08-22T11:00:00Z") }),
    analysis({ id: "only-failed", prNumber: 43, outcome: "error" }),
  ];

  assert.deepEqual(
    latestRunPerPr(rows)
      .map((row) => row.id)
      .sort(),
    ["good", "only-failed"],
  );
});

test("a history row carries its agent, its verdict and how many runs stand behind it", () => {
  const rows = [
    analysis({ id: "second", createdAt: new Date("2026-08-22T10:00:00Z") }),
    analysis({ id: "first", signals: [signal("medium", "a")], sessionIds: ["s1", "s2"] }),
  ];
  const sessions = new Map([
    ["s1", session()],
    [
      "s2",
      session({
        id: "s2",
        startedAt: new Date("2026-08-22T10:00:00Z"),
        endedAt: new Date("2026-08-22T10:00:30Z"),
      }),
    ],
  ]);

  const [row] = historyRows(rows, sessions, new Map());
  assert.equal(row!.id, "second");
  assert.equal(row!.agent, "claude-code");
  assert.equal(row!.verdict, "published");
  assert.equal(row!.runs, 2);
  // An open pull request belongs in the log: the state is a column, not a filter.
  assert.equal(row!.state, "open");

  // The duration is the sessions' wall clock, not the run's.
  const [withSessions] = historyRows([rows[1]!], sessions, new Map());
  assert.equal(withSessions!.durationSec, 252 + 30);
  assert.equal(withSessions!.insightCount, 1);
  assert.equal(withSessions!.score, 5);

  const [untitled] = historyRows([analysis({ prTitle: null })], sessions, new Map());
  assert.equal(untitled!.title, "No Name Given");
});

test("history filters on what the row shows and on what its signals say", () => {
  const states = new Map<string, PrState>([[prKey("acme/api", 43), "merged"]]);
  const rows = [
    analysis({ id: "a", signals: [signal("high", "boom", "destructive_command")] }),
    analysis({ id: "b", prNumber: 43, outcome: "silent", sessionIds: ["s2"] }),
  ];
  const sessions = new Map([
    ["s1", session()],
    ["s2", session({ id: "s2", agent: "kimi" })],
  ]);

  const ids = (filter: Parameters<typeof historyRows>[3]) =>
    historyRows(rows, sessions, states, filter).map((row) => row.id);

  assert.deepEqual(ids({ agent: "kimi-cli" }), ["b"]);
  assert.deepEqual(ids({ verdict: "nothing_found" }), ["b"]);
  assert.deepEqual(ids({ state: "merged" }), ["b"]);
  assert.deepEqual(ids({ severity: "critical" }), ["a"]);
  assert.deepEqual(ids({ category: "destructive_command" }), ["a"]);
  assert.deepEqual(ids({ repo: "acme/web" }), []);

  // The window cuts by run date, and it cuts the run count with it.
  const old = analysis({ id: "old", createdAt: new Date("2026-07-01T09:00:00Z") });
  const windowed = historyRows([rows[0]!, old], sessions, states, {
    since: new Date("2026-08-01T00:00:00Z"),
  });
  assert.deepEqual(
    windowed.map((row) => row.id),
    ["a"],
  );
  assert.equal(windowed[0]!.runs, 1);
});

test("the run chain reads a vanished signal as a fix and lets a failed run pass", () => {
  const rows = [
    analysis({
      id: "r1",
      createdAt: new Date("2026-08-20T09:00:00Z"),
      signals: [signal("high", "a"), signal("medium", "b")],
    }),
    analysis({
      id: "r2",
      createdAt: new Date("2026-08-21T09:00:00Z"),
      signals: [signal("high", "a"), signal("low", "c")],
    }),
    analysis({ id: "r3", createdAt: new Date("2026-08-22T09:00:00Z"), outcome: "error" }),
  ];

  const chain = runChain(rows);
  assert.deepEqual(
    chain.map((run) => [run.id, run.added, run.resolved]),
    [
      ["r1", 2, 0],
      // `b` is gone and `c` is new; `a` is the same finding on the same file.
      ["r2", 1, 1],
      // A crash computed nothing, so it claims neither, and the next real run
      // is still compared against r2.
      ["r3", 0, 0],
    ],
  );
  assert.equal(chain[0]!.sha, "a3f91c2");
  assert.equal(chain[2]!.verdict, "error");
});

test("the trend counts a week once per pull request and keeps empty weeks", () => {
  const now = Date.parse("2026-08-22T12:00:00Z");
  const week = 7 * 24 * 60 * 60 * 1000;
  const rows = [
    // Two runs on the same pull request this week: one week of news, not two.
    analysis({ id: "new", createdAt: new Date(now - 1000), signals: [signal("high", "a")] }),
    analysis({
      id: "older",
      createdAt: new Date(now - 2000),
      signals: [signal("high", "a"), signal("low", "b")],
    }),
    analysis({
      id: "last-week",
      prNumber: 43,
      createdAt: new Date(now - week - 1000),
      signals: [signal("medium", "c")],
    }),
    // Outside the window entirely.
    analysis({ id: "ancient", prNumber: 44, createdAt: new Date(now - 5 * week) }),
  ];

  const trend = trendBuckets(rows, { weeks: 3, now });
  assert.equal(trend.length, 3);
  assert.deepEqual(trend[2]!.counts, { critical: 1, friction: 0, assumption: 0 });
  assert.equal(trend[2]!.prs, 1);
  assert.deepEqual(trend[1]!.counts, { critical: 0, friction: 1, assumption: 0 });
  assert.deepEqual(trend[0]!.counts, { critical: 0, friction: 0, assumption: 0 });
});

test("spend sums what the runs cost and takes the median of how long they took", () => {
  const rows = [
    analysis({ id: "a", costUsd: 0.0012, durationMs: 1000, tokensIn: 100, tokensOut: 10 }),
    analysis({ id: "b", outcome: "reused", costUsd: 0, durationMs: 50 }),
    analysis({ id: "c", costUsd: 0.0008, durationMs: 9000, tokensIn: 200, tokensOut: 20 }),
  ];

  const spend = spendSummary(rows);
  assert.equal(spend.runs, 3);
  assert.equal(spend.reused, 1);
  assert.equal(spend.paid, 2);
  assert.equal(spend.costUsd, 0.002);
  assert.equal(spend.tokensIn, 300);
  assert.equal(spend.tokensOut, 30);
  // Median, so the one slow deep run does not become "what a run takes".
  assert.equal(spend.medianDurationMs, 1000);
  assert.equal(spendSummary([]).medianDurationMs, null);
});

test("follow-through only counts pull requests that were pushed to again", () => {
  const rows = [
    analysis({
      id: "r1",
      createdAt: new Date("2026-08-20T09:00:00Z"),
      signals: [signal("high", "a"), signal("medium", "b")],
    }),
    analysis({
      id: "r2",
      createdAt: new Date("2026-08-21T09:00:00Z"),
      signals: [signal("high", "a")],
    }),
    // One run only: it has no "after", so it answers nothing either way.
    analysis({ id: "single", prNumber: 43, signals: [signal("low", "c")] }),
  ];

  assert.deepEqual(followThrough(rows), { resolved: 1, outstanding: 1, prs: 1 });
  assert.deepEqual(followThrough([]), { resolved: 0, outstanding: 0, prs: 0 });
});

test("the session log lists an upload that never reached a pull request", () => {
  const sessions: SessionLogSource[] = [
    {
      ...session(),
      repoFullName: "acme/api",
      branch: "feat/limiter",
      hasFileEdits: true,
    },
    {
      ...session({ id: "s2", agent: "codex", startedAt: new Date("2026-08-21T09:00:00Z") }),
      repoFullName: "acme/api",
      branch: "spike/idea",
      hasFileEdits: false,
    },
  ];

  const rows = sessionLogRows(sessions, [analysis({ sessionIds: ["s1"] })]);
  assert.deepEqual(
    rows.map((row) => [row.id, row.agent, row.pr?.number ?? null]),
    [
      ["s1", "claude-code", 42],
      // No analysis ever selected it — and this is the only screen that says so.
      ["s2", "codex-cli", null],
    ],
  );
  assert.equal(rows[1]!.hasFileEdits, false);
  assert.deepEqual(sessionLogRows(sessions, [], { agent: "codex-cli" }).length, 1);
});
