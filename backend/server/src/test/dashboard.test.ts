import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activePrs,
  agentsSeen,
  archivedPrs,
  hotSpots,
  latestPerPr,
  logbookRows,
  parseView,
  parseWindowDays,
  prKey,
  scopeTo,
  scoreOf,
  severityCounts,
  splitBy,
  terminalNotes,
  viewCounts,
  viewOfPr,
  viewOfRow,
} from "../dashboard.js";
import type { AnalysisRow, SessionRow } from "../dashboard.js";
import type { PrState } from "../webhooks.js";
import type { Signal } from "../stage2.js";

function signal(severity: string, ...files: string[]): Signal {
  return { severity, files } as unknown as Signal;
}

function analysis(overrides: Partial<AnalysisRow> = {}): AnalysisRow {
  return {
    id: "an1",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: "Rate limiter",
    prBranch: "feat/limiter",
    sessionIds: ["s1"],
    outcome: "published",
    signals: [],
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

test("only the newest run of a pull request reaches the triage list", () => {
  const rows = [
    analysis({ id: "new", createdAt: new Date("2026-08-22T10:00:00Z") }),
    analysis({ id: "old", createdAt: new Date("2026-08-21T10:00:00Z") }),
    analysis({ id: "other", prNumber: 43 }),
  ];

  assert.deepEqual(
    latestPerPr(rows).map((row) => row.id),
    ["new", "other"],
  );

  // A failed attempt computed nothing, so the last real verdict stands.
  const withError = [
    analysis({ id: "failed", outcome: "error" }),
    analysis({ id: "good" }),
  ];
  assert.deepEqual(
    latestPerPr(withError).map((row) => row.id),
    ["good"],
  );
});

test("a card carries the front end's severities, its agent and its status", () => {
  const rows = [
    analysis({ signals: [signal("high"), signal("high"), signal("low")] }),
    analysis({ id: "an2", prNumber: 43, sessionIds: ["s2"], signals: [] }),
  ];
  const sessions = new Map([
    ["s1", session()],
    ["s2", session({ id: "s2", agent: "codex" })],
  ]);
  const queued = new Set([prKey("acme/api", 43)]);

  const [first, second] = activePrs(rows, sessions, queued, new Map());

  assert.equal(first!.agent, "claude-code");
  assert.deepEqual(first!.counts, { critical: 2, assumption: 1 });
  // Three signals, the worst of them critical: the top of the CRITICAL band.
  assert.equal(first!.score, 10);
  // Nothing queued for this pull request.
  assert.equal(first!.status, "ready");
  assert.equal(first!.href, "/pr/an1");
  assert.equal(first!.branch, "feat/limiter");

  assert.equal(second!.agent, "codex-cli");
  // Queued, and a verdict already exists: this is a re-analysis.
  assert.equal(second!.status, "reanalyzing");
  assert.equal(second!.score, 1);

  // An upload from a client too old to send one has no agent to show.
  const [orphan] = activePrs(
    [analysis({ sessionIds: ["gone"] })],
    new Map(),
    new Set(),
    new Map(),
  );
  assert.equal(orphan!.agent, "unknown");
});

test("severity counts translate every backend severity and drop none", () => {
  assert.deepEqual(
    severityCounts([signal("high"), signal("medium"), signal("medium")]),
    {
      critical: 1,
      friction: 2,
    },
  );
  assert.deepEqual(severityCounts([]), {});
});

test("the logbook takes its duration from the sessions, not from the run", () => {
  const rows = [
    analysis({ signals: [signal("medium")], sessionIds: ["s1", "s2"] }),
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

  const [row] = logbookRows(rows, sessions, new Map());
  assert.equal(row!.date, "2026-08-22");
  assert.equal(row!.durationSec, 252 + 30);
  assert.equal(row!.insightCount, 1);
  assert.equal(row!.score, 5);
  // A pull request whose title never arrived still needs a label, and it cannot
  // be the number: the row prints that itself, one column over.
  const [untitled] = logbookRows(
    [analysis({ prTitle: null })],
    sessions,
    new Map(),
  );
  assert.equal(untitled!.title, "No Name Given");
});

test("hot spots rank by severity first, count only inside a band", () => {
  const rows = [
    analysis({
      sessionIds: ["s1"],
      signals: [
        signal("high", "src/auth.ts"),
        signal("low", "src/auth.ts"),
        signal("medium", "lib/quota.ts"),
      ],
    }),
    analysis({
      id: "an2",
      sessionIds: ["s2"],
      signals: [signal("low", "lib/quota.ts"), signal("low", "lib/quota.ts")],
    }),
  ];

  const { items, sessions } = hotSpots(rows);
  // quota.ts comes back more often, but auth.ts holds a critical.
  assert.equal(items[0]!.path, "src/auth.ts");
  assert.equal(items[0]!.failures, 2);
  assert.equal(items[0]!.dominant, "critical");
  assert.equal(items[1]!.path, "lib/quota.ts");
  assert.equal(items[1]!.failures, 3);
  assert.equal(items[1]!.dominant, "friction");
  // "Based on N sessions this week" counts sessions, not analyses.
  assert.equal(sessions, 2);

  // Same severity: the file that keeps coming back goes first.
  const sameBand = hotSpots([
    analysis({
      signals: [signal("low", "a.ts"), signal("low", "b.ts"), signal("low", "b.ts")],
    }),
  ]);
  assert.deepEqual(
    sameBand.items.map((item) => item.path),
    ["b.ts", "a.ts"],
  );
});

test("agentsSeen names every CLI once, and never invents gemini", () => {
  const seen = agentsSeen([
    session(),
    session({ id: "s2", agent: "codex" }),
    session({ id: "s3", agent: "claude" }),
    session({ id: "s4", agent: null }),
  ]);
  assert.deepEqual(seen, ["claude-code", "codex-cli"]);
});

test("terminal notes carry the label the comment uses and a task naming the pull request", () => {
  const row = analysis({
    prNumber: 7,
    signals: [
      {
        category: "test_modified_to_pass",
        severity: "high",
        confidence: 0.9,
        title: "Assertion removed",
        body: "The agent dropped the assertion instead of fixing the rounding.",
        files: ["tests/test_rounding.py"],
        diffLine: 42,
        anchor: { sessionId: "s1", uuid: "u1", kind: "tool_use" },
        survivedToDiff: true,
      },
    ] as unknown as AnalysisRow["signals"],
  });

  const [note] = terminalNotes(row);

  assert.equal(note?.label, "Test weakened to pass");
  assert.equal(note?.file, "tests/test_rounding.py");
  assert.equal(note?.line, 42);
  assert.match(
    note!.prompt,
    /In tests\/test_rounding\.py around line 42: ISY flagged "Test weakened to pass"/,
  );
  assert.match(note!.prompt, /behind acme\/api#7/);
  // The machine key never leaves the pipeline (§8).
  assert.ok(!note!.prompt.includes("test_modified_to_pass"));
});

test("a run with no signals yields no notes rather than an empty note", () => {
  assert.deepEqual(terminalNotes(analysis({ signals: null })), []);
});

test("the two zones split a pull request by state, and neither shows it twice", () => {
  const rows = [
    // Two runs of an open pull request, and two of a merged one.
    analysis({ id: "open-new", createdAt: new Date("2026-08-22T10:00:00Z") }),
    analysis({ id: "open-old", createdAt: new Date("2026-08-21T10:00:00Z") }),
    analysis({ id: "gone-new", prNumber: 43, createdAt: new Date("2026-08-22T11:00:00Z") }),
    analysis({ id: "gone-old", prNumber: 43, createdAt: new Date("2026-08-20T11:00:00Z") }),
  ];
  // No row for 42: a pull request nothing has closed is open.
  const states = new Map<string, PrState>([[prKey("acme/api", 43), "merged"]]);

  const active = activePrs(rows, new Map(), new Set(), states);
  assert.deepEqual(
    active.map((pr) => pr.id),
    ["open-new"],
  );

  const archived = archivedPrs(rows, states);
  assert.deepEqual(
    archived.map((row) => row.id),
    ["gone-new"],
  );

  // Which is the state the archive labels its row with.
  const [logged] = logbookRows(archived, new Map(), states);
  assert.equal(logged!.state, "merged");
  assert.equal(logged!.number, 43);
});

test("a quiet run is scored without touching the sessions behind it", () => {
  assert.equal(scoreOf(analysis({ signals: [] })), 1);
  assert.equal(scoreOf(analysis({ signals: [signal("low")] })), 3);
  // Not an array, which is what a row written before signals existed holds.
  assert.equal(scoreOf(analysis({ signals: null })), 1);
});

test("the tabs split a pull request by whether ISY had anything to say", () => {
  const rows = [
    analysis({ id: "loud", signals: [signal("high")] }),
    analysis({ id: "quiet", prNumber: 43, signals: [] }),
    analysis({ id: "mild", prNumber: 44, signals: [signal("low")] }),
    analysis({ id: "rough", prNumber: 45, signals: [signal("medium")] }),
  ];

  const split = splitBy(
    activePrs(rows, new Map(), new Set(), new Map()),
    viewOfPr,
  );
  assert.deepEqual(split.work.map((pr) => pr.id), ["loud", "rough"]);
  assert.deepEqual(split.clean.map((pr) => pr.id), ["quiet", "mild"]);
  assert.deepEqual(viewCounts(split), { work: 2, clean: 2 });

  // The same rule over stored rows, which is what the archive pages on.
  assert.equal(viewOfRow(rows[0]!), "work");
  assert.equal(viewOfRow(rows[1]!), "clean");
  // An assumption is a note, not a finding: it leaves the pull request clean,
  // the same green the card prints. Friction is where attention starts.
  assert.equal(viewOfRow(rows[2]!), "clean");
  assert.equal(viewOfRow(rows[3]!), "work");
});

test("an analysis still in flight is never filed as clean", () => {
  // It scores 1 because it has no signals *yet*: filing it under `clean` would
  // make a freshly opened pull request vanish for the length of the cascade.
  const rows = [
    analysis({ id: "first", signals: [], outcome: "queued" }),
    analysis({ id: "again", prNumber: 43, signals: [], outcome: "published" }),
  ];
  const queued = new Set([prKey("acme/api", 42), prKey("acme/api", 43)]);

  const split = splitBy(activePrs(rows, new Map(), queued, new Map()), viewOfPr);
  assert.deepEqual(split.work.map((pr) => pr.status), ["pending", "reanalyzing"]);
  assert.deepEqual(split.clean, []);
});

test("the repository filter narrows the user's scope and never widens it", () => {
  const mine = ["acme/api", "acme/web"];
  assert.deepEqual(scopeTo(mine, "acme/web"), ["acme/web"]);
  assert.deepEqual(scopeTo(mine, undefined), mine);
  // A name from the URL is not a grant: someone else's repository leaves the
  // scope as it was rather than reading it.
  assert.deepEqual(scopeTo(mine, "evil/secrets"), mine);
});

test("the default tab is the one with the findings", () => {
  assert.equal(parseView(undefined), "work");
  assert.equal(parseView("work"), "work");
  assert.equal(parseView("clean"), "clean");
  // Nothing else is a tab, and a typo must not empty the screen.
  assert.equal(parseView("quiet"), "work");
});

test("parseWindowDays maps period windows to day counts correctly", () => {
  assert.equal(parseWindowDays("6h"), 0.25);
  assert.equal(parseWindowDays("24h"), 1);
  assert.equal(parseWindowDays("1d"), 1);
  assert.equal(parseWindowDays("day"), 1);
  assert.equal(parseWindowDays("2w"), 14);
  assert.equal(parseWindowDays("14d"), 14);
  assert.equal(parseWindowDays("1m"), 30);
  assert.equal(parseWindowDays("30d"), 30);
  assert.equal(parseWindowDays("month"), 30);
  assert.equal(parseWindowDays("7d"), 7);
  assert.equal(parseWindowDays("week"), 7);
  assert.equal(parseWindowDays(undefined), 7);
  assert.equal(parseWindowDays("unknown"), 7);
});

