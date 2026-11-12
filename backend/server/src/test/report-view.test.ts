import assert from "node:assert/strict";
import { test } from "node:test";
import { structuredPatch } from "diff";
import { parseLines } from "isy/parser";
import { maskTranscript } from "../mask.js";
import type { ToolUse } from "isy/types";
import {
  CLEAN_CEILING,
  buildReportView,
  codeOfRead,
  diffOfEdit,
  feedNodes,
  frictionIndex,
  groupNodes,
  isClean,
  transcriptMessages,
} from "../report-view.js";
import type { FeedNodeData } from "../report-view.js";
import type { Signal } from "../stage2.js";

const START = "2026-08-22T09:00:00.000Z";

function at(seconds: number): string {
  return new Date(Date.parse(START) + seconds * 1000).toISOString();
}

function user(uuid: string, seconds: number, text: string): string {
  return JSON.stringify({
    type: "user",
    uuid,
    timestamp: at(seconds),
    message: { role: "user", content: [{ type: "text", text }] },
  });
}

function assistant(uuid: string, seconds: number, content: unknown[]): string {
  return JSON.stringify({
    type: "assistant",
    uuid,
    timestamp: at(seconds),
    message: { role: "assistant", content },
  });
}

function toolResult(
  uuid: string,
  seconds: number,
  id: string,
  text: string,
): string {
  return JSON.stringify({
    type: "user",
    uuid,
    timestamp: at(seconds),
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content: text }],
    },
  });
}

function use(
  id: string,
  name: string,
  input: Record<string, unknown>,
): unknown {
  return { type: "tool_use", id, name, input };
}

const LINES = [
  user("u1", 0, "Add a rate limiter."),
  assistant("a1", 4, [{ type: "thinking", thinking: "secret reasoning" }]),
  assistant("a2", 6, [{ type: "text", text: "I will add the middleware." }]),
  assistant("a3", 10, [use("t1", "Read", { file_path: "src/gateway.ts" })]),
  toolResult("r1", 11, "t1", "line one\nline two"),
  assistant("a4", 14, [use("t2", "Grep", { pattern: "limiter" })]),
  assistant("a5", 18, [use("t3", "Glob", { pattern: "src/**" })]),
  assistant("a6", 22, [use("t4", "Read", { file_path: "src/auth.ts" })]),
  assistant("a7", 30, [
    use("t5", "Edit", {
      file_path: "src/auth.ts",
      old_string: "if (!user) throw new AuthError();",
      new_string: "// TODO",
    }),
  ]),
  assistant("a8", 40, [use("t6", "Bash", { command: "npm test" })]),
  toolResult("r2", 44, "t6", "ok"),
];

test("a question to the user is named for what it is, and its text stays out", () => {
  const session = parseLines([
    assistant("q1", 1, [
      use("t1", "request_user_input_async", {
        questions: [{ title: "Send the traceback" }],
      }),
    ]),
  ]);
  assert.deepEqual(
    feedNodes(session, Date.parse(START)).map((node) => node.label),
    ["Asking the user"],
  );
});

test("a path of tens of thousands of slashes costs the page next to nothing", () => {
  const slashes = "/".repeat(60_000);
  const session = parseLines([
    assistant("s1", 1, [use("t1", "Read", { file_path: `${slashes}a` })]),
    assistant("s2", 2, [use("t2", "Read", { file_path: `b${slashes}` })]),
    assistant("s3", 3, [use("t3", "Read", { file_path: `${slashes}c${slashes}d${slashes}` })]),
  ]);

  const started = performance.now();
  const nodes = feedNodes(session, Date.parse(START));
  const took = performance.now() - started;

  assert.ok(took < 2000, `the feed took ${Math.round(took)} ms`);
  assert.deepEqual(
    nodes.map((node) => node.target),
    ["a", "b", "d"],
  );
});

test("a file is named by its last part, however its path is written", () => {
  const session = parseLines(
    [
      "/repo/src/core.py",
      "src/core.py/",
      "C:\\repo\\src\\core.py",
      "C:\\repo/src\\core.py\\\\",
      "core.py",
      "/a//b//",
      "/a",
      "/",
      "\\\\",
    ].map((path, index) => assistant(`n${index}`, index, [use(`t${index}`, "Read", { file_path: path })])),
  );

  assert.deepEqual(
    feedNodes(session, Date.parse(START)).map((node) => [node.label, node.target]),
    [
      ["Reading …/src/core.py", "core.py"],
      ["Reading src/core.py/", "core.py"],
      ["Reading …/src/core.py", "core.py"],
      ["Reading …/src/core.py", "core.py"],
      ["Reading core.py", "core.py"],
      ["Reading /a/b", "b"],
      ["Reading /a", "a"],
      ["Reading /", undefined],
      ["Reading /", undefined],
    ],
  );
});

test("an absolute path is shown relative to where the agent worked", () => {
  const cwd = "/home/main/Documents/Code/Team/isy-test";
  const line = (
    uuid: string,
    seconds: number,
    input: Record<string, unknown>,
  ): string =>
    JSON.stringify({
      type: "assistant",
      uuid,
      cwd,
      timestamp: at(seconds),
      message: { role: "assistant", content: [use(uuid, "Read", input)] },
    });

  // Through the door every transcript leaves storage by: masking is what
  // makes a path under the working directory relative, and the feed labels what
  // masking left rather than relativising a second time against a `cwd` that
  // masking already turned into `.`.
  const session = parseLines(
    maskTranscript(
      [
        line("p1", 1, { file_path: `${cwd}/click/src/click/core.py` }),
        line("p2", 2, { file_path: "/etc/hosts" }),
        line("p3", 3, {
          file_path: "/usr/lib/python3/site-packages/click/core.py",
        }),
        line("p4", 4, { file_path: "src/relative.ts" }),
      ].join("\n"),
    ).split("\n"),
  );
  const nodes = feedNodes(session, Date.parse(START));

  assert.deepEqual(
    nodes.map((node) => node.label),
    [
      "Reading click/src/click/core.py",
      // Two segments is already the whole path, so nothing is elided.
      "Reading /etc/hosts",
      // Outside the working directory the tail is kept and the cut is marked.
      "Reading …/click/core.py",
      // A relative path is already how the reader would say it.
      "Reading src/relative.ts",
    ],
  );
  // What the label cut is kept for the hover; a whole path carries nothing more.
  assert.deepEqual(
    nodes.map((node) => node.path),
    [
      undefined,
      undefined,
      "/usr/lib/python3/site-packages/click/core.py",
      undefined,
    ],
  );
});

test("the feed says what the agent did without quoting what anyone said", () => {
  const session = parseLines(LINES);
  const nodes = feedNodes(session, Date.parse(START));

  const labels = nodes.map((node) => node.label);
  assert.deepEqual(labels.slice(0, 3), [
    "User message",
    "Thinking",
    "Assistant message",
  ]);
  // Privacy: neither the prompt nor the thinking text reaches a label.
  assert.ok(
    !labels.some((label) => /rate limiter|secret reasoning/.test(label)),
  );
  // A tool call is what the agent did, so its argument is fair game.
  assert.ok(labels.includes("Reading src/gateway.ts"));
  assert.ok(labels.includes("Editing src/auth.ts"));
  assert.ok(labels.includes("npm test"));

  const kinds = nodes.map((node) => node.kind);
  assert.deepEqual(kinds.slice(0, 3), ["message", "thinking", "message"]);
  assert.equal(nodes.find((node) => node.label === "npm test")?.kind, "exec");
  // Seconds from the start of the session, not wall-clock.
  assert.equal(nodes[0]!.t, 0);
  assert.equal(nodes.find((node) => node.label === "npm test")?.t, 40);
});

const node = (
  id: string,
  kind: FeedNodeData["kind"],
  t: number,
  extra: Partial<FeedNodeData> = {},
): FeedNodeData => ({ id, t, kind, label: id, hasTrace: true, ...extra });

test("three consecutive nodes of one kind collapse into a group, two do not", () => {
  const two = groupNodes([
    node("a", "read", 1),
    node("b", "read", 2),
    node("c", "exec", 4),
  ]);
  assert.deepEqual(
    two.map((item) => item.type),
    ["node", "node", "node"],
  );

  const three = groupNodes([
    node("a", "read", 1),
    node("b", "read", 5),
    node("c", "read", 9),
    node("d", "exec", 10),
  ]);
  assert.deepEqual(
    three.map((item) => item.type),
    ["group", "node"],
  );
  const group = three[0]!;
  assert.equal(group.type === "group" && group.items.length, 3);
  // No group marker exists in a transcript: the span is first node to last.
  assert.equal(group.type === "group" && group.durationSec, 8);
});

test("a run is one object, not one tool: reads and edits on a file are one group", () => {
  const items = groupNodes([
    node("a", "read", 1, { target: "core.py", label: "Reading src/core.py" }),
    node("b", "thinking", 4, { quiet: true }),
    node("c", "read", 6, { target: "core.py", label: "Reading src/core.py" }),
    node("d", "message", 9, { quiet: true, label: "Assistant message" }),
    node("e", "write", 12, { target: "core.py", label: "Editing src/core.py" }),
    node("f", "read", 20, { target: "cli.py", label: "Reading src/cli.py" }),
  ]);

  assert.deepEqual(
    items.map((item) => item.type),
    ["group", "node"],
  );
  const group = items[0]!;
  assert.equal(group.type === "group" && group.label, "Edited core.py");
  // The edit names the run; the reads that led to it do not.
  assert.equal(group.type === "group" && group.kind, "write");
  assert.equal(group.type === "group" && group.durationSec, 11);
  // Two reads of one file are one act, and neither the thinking nor the prose
  // between them is a row of its own.
  assert.deepEqual(
    group.type === "group"
      ? group.items.map((item) => [item.label, item.repeat ?? 1])
      : [],
    [
      ["Reading src/core.py", 2],
      ["Editing src/core.py", 1],
    ],
  );
  assert.equal(group.type === "group" && group.absorbed, 2);
});

test("a sweep through many files is still one run, counted rather than named", () => {
  const items = groupNodes([
    node("a", "read", 0, { target: "models.rs" }),
    node("b", "read", 2, { target: "db.rs" }),
    node("c", "read", 4, { target: "lib.rs" }),
    node("d", "read", 6, { target: "main.rs" }),
  ]);
  const group = items[0]!;
  assert.equal(group.type === "group" && group.label, "Explored 4 files");
});

test("a run that did one thing is a row with its counts, not a panel", () => {
  const items = groupNodes([
    node("a", "write", 0, { target: "core.py", label: "Editing src/core.py" }),
    node("b", "thinking", 3, { quiet: true }),
    node("c", "write", 6, { target: "core.py", label: "Editing src/core.py" }),
    node("d", "message", 9, { quiet: true, label: "Assistant message" }),
  ]);

  assert.deepEqual(
    items.map((item) => item.type),
    ["node"],
  );
  const row = items[0]!;
  assert.equal(row.type === "node" && row.label, "Editing src/core.py");
  assert.equal(row.type === "node" && row.repeat, 2);
  assert.equal(row.type === "node" && row.absorbed, 2);
});

test("a pause and a user turn each end a run", () => {
  const paused = groupNodes([
    node("a", "read", 0, { target: "core.py" }),
    node("b", "read", 10, { target: "core.py" }),
    node("c", "read", 20, { target: "core.py" }),
    node("d", "read", 200, { target: "core.py" }),
    node("e", "read", 210, { target: "core.py" }),
  ]);
  // Same file either side of the gap, so only the gap can have split them: the
  // three before it are a group, the two after are too few to be one.
  assert.deepEqual(
    paused.map((item) => item.type),
    ["group", "node", "node"],
  );

  const turn = groupNodes([
    node("a", "read", 0, { target: "core.py" }),
    node("b", "thinking", 2, { quiet: true }),
    node("u", "message", 4, { label: "User message" }),
    node("c", "read", 6, { target: "core.py" }),
    node("d", "read", 8, { target: "core.py" }),
    node("e", "read", 10, { target: "core.py" }),
    node("f", "read", 12, { target: "core.py" }),
  ]);
  // The read and the thinking behind it are one row; the turn stands between
  // that row and the run it set off.
  assert.deepEqual(
    turn.map((item) => item.type),
    ["node", "node", "group"],
  );
  assert.equal(turn[0]!.type === "node" && turn[0]!.absorbed, 1);
  assert.equal(turn[1]!.type === "node" && turn[1]!.label, "User message");
});

test("a run of nothing but reasoning keeps its nodes and its plural label", () => {
  const items = groupNodes([
    node("a", "thinking", 0, { quiet: true }),
    node("b", "thinking", 2, { quiet: true }),
    node("c", "thinking", 4, { quiet: true }),
    node("d", "thinking", 6, { quiet: true }),
  ]);
  const group = items[0]!;
  assert.equal(group.type === "group" && group.kind, "thinking");
  assert.equal(group.type === "group" && group.label, undefined);
  assert.equal(group.type === "group" && group.items.length, 4);
  assert.equal(group.type === "group" && group.absorbed, 0);
});

test("an insight lands on the transcript message its anchor points at", () => {
  const signal = {
    category: "error_suppressed",
    severity: "high",
    confidence: 0.9,
    title: "Guard removed",
    body: "The agent dropped the null check to get the build passing.",
    files: ["src/auth.ts"],
    diffLine: null,
    anchor: { sessionId: "s1", uuid: "a7", kind: "tool_use" },
    survivedToDiff: true,
  } as unknown as Signal;

  const report = buildReportView({
    analysisId: "an1",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: "Rate limiter",
    signals: [signal],
    tokens: 12_000,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 44_000),
        parsed: parseLines(LINES),
      },
    ],
  });

  const insight = report.sessions[0]!.items.find(
    (item) => item.type === "insight",
  );
  assert.ok(insight && insight.type === "insight");
  // The front end has no "high".
  assert.equal(insight.severity, "critical");
  assert.ok(insight.anchorId.startsWith("a7-"));
  // The anchor has to name a message the drawer actually renders.
  assert.ok(
    report.transcript.some((message) => message.id === insight.anchorId),
  );
  assert.equal(insight.t, 30);

  const edit = report.transcript.find((message) => message.toolName === "Edit");
  assert.equal(edit?.diff?.file, "src/auth.ts");
  assert.ok(edit?.diff?.lines.some((line) => line.kind === "del"));

  const read = report.transcript.find((message) => message.toolName === "Read");
  assert.equal(read?.lines, 2);

  assert.equal(report.pr.url, "https://github.com/acme/api/pull/42");
  assert.equal(report.breadcrumbRepo, "api");
  assert.equal(report.friction?.durationSec, 44);
  assert.equal(report.friction?.iterations, 6);
  assert.equal(report.friction?.tokens, 12_000);

  const section = report.sessions[0]!;
  assert.equal(section.index, 1);
  assert.equal(section.id, "sess-1");
  assert.equal(section.agent, "claude-code");
  assert.equal(section.durationSec, 44);
});

test("an anchor on a tool_result lands on the call that asked for it", () => {
  // The model anchors where the failure became visible, which is often the
  // result record — and a result record has no message of its own.
  const signal = {
    category: "error_suppressed",
    severity: "medium",
    confidence: 0.9,
    title: "Test output ignored",
    body: "The agent read the failing output and moved on.",
    files: [],
    diffLine: null,
    anchor: { sessionId: "s1", uuid: "r2", kind: "message" },
    survivedToDiff: true,
  } as unknown as Signal;

  const report = buildReportView({
    analysisId: "an2",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: null,
    signals: [signal],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 44_000),
        parsed: parseLines(LINES),
      },
    ],
  });

  const insight = report.sessions[0]!.items.find(
    (item) => item.type === "insight",
  );
  assert.ok(insight && insight.type === "insight");
  // `r2` answers `t6`, the Bash call in record `a8`.
  assert.ok(insight.anchorId.startsWith("a8-"));
  assert.ok(
    report.transcript.some((message) => message.id === insight.anchorId),
  );
  // Not 0: an insight at t=0 sorts above the first node, which is a lie about
  // when it happened.
  assert.equal(insight.t, 40);
});

test("sessions are sections with their own clock, not one glued timeline", () => {
  // A day later, and a different agent: on one timeline this read as the same
  // run carrying on, and a group could swallow the boundary whole.
  const later = 86_400;
  const second = [
    user("u9", later, "Finish the limiter."),
    JSON.stringify({
      type: "assistant",
      uuid: "b1",
      timestamp: at(later + 12),
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        content: [
          use("t9", "Edit", {
            file_path: "src/limit.ts",
            old_string: "const cap = 10;",
            new_string: "const cap = 100;",
          }),
        ],
      },
    }),
  ];

  const signal = {
    category: "unverified_assumption",
    severity: "medium",
    confidence: 0.9,
    title: "Cap raised blind",
    body: "The agent raised the cap without reading the limiter again.",
    files: ["src/limit.ts"],
    diffLine: null,
    anchor: { sessionId: "sess-2", uuid: "b1", kind: "tool_use" },
    survivedToDiff: true,
  } as unknown as Signal;

  const report = buildReportView({
    analysisId: "an4",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: null,
    signals: [signal],
    tokens: 0,
    sessions: [
      // Out of order on purpose: the sections are numbered by when they ran.
      {
        id: "s2",
        claudeSessionId: "sess-2",
        agent: "codex",
        startedAt: new Date(Date.parse(START) + later * 1000),
        endedAt: new Date(Date.parse(START) + (later + 30) * 1000),
        parsed: parseLines(second),
      },
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 44_000),
        parsed: parseLines(LINES),
      },
    ],
  });

  assert.equal(report.sessions.length, 2);
  const [first, next] = report.sessions as [
    (typeof report.sessions)[number],
    (typeof report.sessions)[number],
  ];

  assert.deepEqual(
    [first.index, next.index],
    [1, 2],
    "numbered by when they ran, not by the order they were handed over",
  );
  assert.equal(first.id, "sess-1");
  assert.equal(next.id, "sess-2");
  assert.equal(next.agent, "codex-cli");
  // Read off the transcript — there is no column for it — and named as a person would.
  assert.equal(next.model, "Sonnet 4.5");
  assert.equal(first.model, undefined);

  // The second section restarts at zero instead of opening at +24:00:00.
  const times = next.items.flatMap((item) =>
    item.type === "group"
      ? item.items.map((node) => node.t)
      : item.type === "node"
        ? [item.t]
        : [],
  );
  assert.deepEqual(times, [0, 12]);
  assert.equal(next.endedAtSec, 12);

  // Nothing from the second session leaked into the first, group or not.
  const ids = first.items.flatMap((item) =>
    item.type === "group" ? item.items.map((node) => node.id) : [item.id],
  );
  assert.ok(ids.every((id) => !id.startsWith("b1-") && !id.startsWith("u9-")));

  // The insight sits in the section its anchor points at.
  assert.ok(!first.items.some((item) => item.type === "insight"));
  const insight = next.items.find((item) => item.type === "insight");
  assert.ok(insight && insight.type === "insight");
  assert.ok(insight.anchorId.startsWith("b1-"));
  assert.equal(insight.t, 12);

  // The friction index is still the pull request's, so both sessions count.
  assert.equal(report.friction?.durationSec, 44 + 30);

  // Each message names its section, so the drawer keeps to the session clicked.
  const sectionOf = (prefix: string) => report.transcript.find((m) => m.id.startsWith(prefix))?.session;
  assert.equal(sectionOf("b1-"), 2);
  assert.ok(report.transcript.filter((m) => m.session === 1).length > 0);
  assert.ok(report.transcript.every((m) => m.session === 1 || m.session === 2));
});

test("a long silence is a row of its own and does not run the section's clock", () => {
  // One upload left open overnight: on wall time the morning's work sat at
  // +20:00:20, and the two passes read as one run, since the clock that told
  // them apart is exactly the one the section no longer counts.
  const night = 20 * 3600;
  const lines = [
    user("u1", 0, "Add a rate limiter."),
    assistant("a1", 20, [use("t1", "Read", { file_path: "src/limit.ts" })]),
    assistant("a2", 30, [use("t2", "Read", { file_path: "src/gate.ts" })]),
    assistant("a3", 40, [use("t3", "Read", { file_path: "src/auth.ts" })]),
    // Next morning: a day break, since the silence crossed midnight UTC.
    assistant("a4", night, [use("t4", "Read", { file_path: "src/limit.ts" })]),
    assistant("a5", night + 10, [
      use("t5", "Read", { file_path: "src/gate.ts" }),
    ]),
    assistant("a6", night + 20, [
      use("t6", "Read", { file_path: "src/auth.ts" }),
    ]),
  ];

  const report = buildReportView({
    analysisId: "an9",
    repoFullName: "acme/api",
    prNumber: 7,
    prTitle: null,
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + (night + 30) * 1000),
        parsed: parseLines(lines),
      },
    ],
  });

  const section = report.sessions[0]!;
  const pauses = section.items.filter((item) => item.type === "pause");
  assert.equal(pauses.length, 1);
  const pause = pauses[0]!;
  assert.equal(pause.type === "pause" && pause.gapSec, night - 40);
  assert.equal(pause.type === "pause" && pause.dayBreak, true);
  assert.equal(pause.type === "pause" && pause.resumedAt, at(night));

  // The silence sits where the work stopped, and the two passes stay two:
  // folding them into one "Explored 3 files" would hide the night whole.
  assert.equal(pause.t, 40);
  assert.deepEqual(
    section.items.map((item) => item.type),
    ["node", "group", "pause", "group"],
  );

  // What follows carries on from where the work stopped, not a day later.
  assert.equal(section.endedAtSec, 60);

  // Both clocks drop the night: the section header and the Friction Index would
  // otherwise report twenty hours of work nobody did.
  assert.equal(section.durationSec, 70);
  assert.equal(report.friction?.durationSec, 70);
});

test("a tool that ran long is work, and only the silence after it is a pause", () => {
  // The forty minutes `npm test` spent running sit between two starts, exactly
  // where a pause would: measured from the call's own start they were read as
  // the agent walking away, and the clock lost them.
  const ran = 40 * 60;
  const idle = 2 * 3600;
  const lines = [
    user("u1", 0, "Run the suite, then fix the cache."),
    assistant("a1", 20, [use("t1", "Bash", { command: "npm test" })]),
    toolResult("r1", 20 + ran, "t1", "ok"),
    assistant("a2", 30 + ran, [
      use("t2", "Read", { file_path: "src/cache.ts" }),
    ]),
    toolResult("r2", 35 + ran, "t2", "line one"),
    // Two hours of nothing, measured from the read's result rather than its call.
    assistant("a3", 35 + ran + idle, [
      use("t3", "Edit", {
        file_path: "src/cache.ts",
        old_string: "const ttl = 60;",
        new_string: "const ttl = 600;",
      }),
    ]),
  ];

  const report = buildReportView({
    analysisId: "an10",
    repoFullName: "acme/api",
    prNumber: 8,
    prTitle: null,
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + (40 + ran + idle) * 1000),
        parsed: parseLines(lines),
      },
    ],
  });

  const section = report.sessions[0]!;
  const pauses = section.items.filter((item) => item.type === "pause");
  assert.equal(pauses.length, 1);
  const pause = pauses[0]!;
  assert.equal(pause.type === "pause" && pause.gapSec, idle);

  // The suite's forty minutes stayed on the clock: the read that followed it
  // sits where it happened, not where the pause would have dragged it back to.
  const times = new Map(
    section.items.flatMap((item) =>
      item.type === "node" ? [[item.label, item.t] as const] : [],
    ),
  );
  assert.equal(times.get("npm test"), 20);
  assert.equal(times.get("Reading src/cache.ts"), 30 + ran);

  // The pause opens where the read's result came back, and the work that came
  // back two hours later carries on from there — five seconds after the read,
  // not on top of it.
  assert.equal(pause.t, 35 + ran);
  assert.equal(times.get("Editing src/cache.ts"), 35 + ran);
  assert.equal(section.durationSec, 40 + ran);
});

test("the worst signal picks the band, the count moves inside it", () => {
  const signal = (severity: string): Signal =>
    ({ severity }) as unknown as Signal;
  const score = (...severities: string[]): number =>
    frictionIndex({
      signals: severities.map(signal),
      iterations: 0,
      durationSec: 0,
      tokens: 0,
    }).score;

  // thresholdOf: 1-4 CLEAN, 5-7 FRICTION, 8-10 CRITICAL.
  assert.equal(score(), 1);
  assert.equal(score("low"), 3);
  assert.equal(score("low", "low"), 4);
  // A count cannot push a band past its ceiling.
  assert.equal(score("low", "low", "low", "low"), 4);
  // One high signal must never print CLEAN.
  assert.equal(score("high"), 8);
  assert.equal(score("high", "medium", "low"), 10);
  assert.equal(score("medium"), 5);
});

test("clean is the band below the lowest signal, not a hand-picked number", () => {
  // The dashboard hides the quiet half by score, so the ceiling has to sit on
  // the friction band's floor: assumptions stay clean, friction never does.
  assert.equal(CLEAN_CEILING, 5);
  assert.equal(isClean(1), true);
  assert.equal(isClean(4), true);
  assert.equal(isClean(CLEAN_CEILING), false);
  assert.equal(isClean(10), false);
});

/** One edit tool call, with only the fields `diffOfEdit` reads. */
function editUse(input: Record<string, unknown>, name = "Edit"): ToolUse {
  return { id: "t1", name, input, recordIndex: 0, isSidechain: false };
}

/** The 30-line function an edit renames one call inside of. */
const BODY = Array.from({ length: 30 }, (_, i) => `  line ${i}`).join("\n");

test("a one-line change shows the change and its context, not both whole sides", () => {
  const before = BODY;
  const after = BODY.replace("  line 15", "  line fifteen");

  const diff = diffOfEdit(
    editUse({ file_path: "src/a.ts", old_string: before, new_string: after }),
  );

  assert.ok(diff);
  // One hunk header, three lines of context either side, one `-` and one `+`.
  assert.equal(diff.lines.length, 9);
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "del").map((l) => l.text),
    ["  line 15"],
  );
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "add").map((l) => l.text),
    ["  line fifteen"],
  );
  assert.equal(diff.truncated, undefined);
});

test("the hunk header carries real ranges and the lines carry both numbers", () => {
  const diff = diffOfEdit(
    editUse({
      file_path: "src/a.ts",
      old_string: "a\nb\nc",
      new_string: "a\nB\nc",
    }),
  );

  assert.ok(diff);
  assert.equal(diff.lines[0]?.kind, "meta");
  assert.match(diff.lines[0]!.text, /^@@ -1,3 \+1,3 @@$/);

  const context = diff.lines.find((l) => l.kind === "context");
  assert.equal(context?.oldNum, 1);
  assert.equal(context?.newNum, 1);

  const del = diff.lines.find((l) => l.kind === "del");
  assert.equal(del?.oldNum, 2);
  assert.equal(del?.newNum, undefined);

  const add = diff.lines.find((l) => l.kind === "add");
  assert.equal(add?.newNum, 2);
  assert.equal(add?.oldNum, undefined);
});

test("no marker is baked into the text", () => {
  const diff = diffOfEdit(
    editUse({ file_path: "src/a.ts", old_string: "x", new_string: "y" }),
  );
  assert.ok(diff);
  for (const line of diff.lines) {
    if (line.kind === "meta") continue;
    assert.ok(
      !line.text.startsWith("+") && !line.text.startsWith("-"),
      line.text,
    );
  }
});

test("a Write is one addition, since there is nothing it replaced", () => {
  const diff = diffOfEdit(
    editUse({ file_path: "src/a.ts", content: "one\ntwo" }, "Write"),
  );

  assert.ok(diff);
  assert.equal(diff.lines.filter((l) => l.kind === "del").length, 0);
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "add").map((l) => l.text),
    ["one", "two"],
  );
});

test("a MultiEdit renders every pair it carried", () => {
  const diff = diffOfEdit(
    editUse(
      {
        file_path: "src/a.ts",
        edits: [
          { old_string: "alpha", new_string: "ALPHA" },
          { old_string: "beta", new_string: "BETA" },
        ],
      },
      "MultiEdit",
    ),
  );

  assert.ok(diff);
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "add").map((l) => l.text),
    ["ALPHA", "BETA"],
  );
  assert.equal(diff.lines.filter((l) => l.kind === "meta").length, 2);
});

test("a long diff is cut and says how much it cut", () => {
  const after = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");

  const diff = diffOfEdit(
    editUse({ file_path: "src/a.ts", content: after }, "Write"),
  );

  assert.ok(diff);
  assert.equal(diff.lines.length, 80);
  assert.equal(diff.truncated, 121); // 1 hunk header + 200 lines, less the 80 kept.
});

test("an edit that changed nothing has no diff at all", () => {
  assert.equal(
    diffOfEdit(
      editUse({
        file_path: "src/a.ts",
        old_string: "same",
        new_string: "same",
      }),
    ),
    undefined,
  );
});

test("an edit with nothing in common prints both sides whole, and soon", () => {
  const started = performance.now();
  const diff = diffOfEdit(
    editUse({
      file_path: "src/a.ts",
      old_string: "a\n".repeat(12_000),
      new_string: "b\n".repeat(12_000),
    }),
  );

  assert.ok(performance.now() - started < 1000);
  assert.deepEqual(diff?.lines.slice(0, 2), [
    { kind: "meta", text: "@@ -1,12000 +1,12000 @@" },
    { kind: "del", oldNum: 1, text: "a" },
  ]);
  assert.equal(diff?.truncated, 24_001 - 80);
});

test("a long edit that changed one line keeps its real diff", () => {
  const before = Array.from({ length: 20_000 }, (_, i) => `line ${i}`).join("\n");
  const after = before.replace("line 9000\n", "line nine thousand\n");

  const diff = diffOfEdit(
    editUse({ file_path: "src/a.ts", old_string: before, new_string: after }),
  );

  assert.deepEqual(
    diff?.lines.map((line) => line.kind),
    ["meta", "context", "context", "context", "del", "add", "context", "context", "context"],
  );
});

test("a side with no other to compare to reads as the library prints it", () => {
  const texts = ["a", "a\n", "a\nb", "a\n\nb\n", "\n", "\n\n", "a\r\nb\r\n", "a\r\n\r\n", "\r"];
  for (const text of texts) {
    for (const [before, after] of [["", text], [text, ""]] as const) {
      const [hunk] = structuredPatch("a", "b", before, after, "", "", { context: 3 }).hunks;
      const input = before
        ? { file_path: "src/a.ts", old_string: before, new_string: after }
        : { file_path: "src/a.ts", content: after };

      const diff = diffOfEdit(editUse(input, before ? "Edit" : "Write"));

      assert.equal(
        diff?.lines[0]?.text,
        `@@ -${hunk!.oldStart},${hunk!.oldLines} +${hunk!.newStart},${hunk!.newLines} @@`,
      );
      assert.deepEqual(
        diff?.lines.slice(1).map((line) => line.text),
        hunk!.lines.filter((line) => !line.startsWith("\\")).map((line) => line.slice(1)),
      );
    }
  }
});

/** One `Edit` call, in a record of its own. */
function editLine(uuid: string, seconds: number, before: string, after: string): string {
  return assistant(uuid, seconds, [
    use(uuid, "Edit", { file_path: "src/a.ts", old_string: before, new_string: after }),
  ]);
}

test("a page of many edits with nothing in common is not many times as slow", () => {
  // Each is cheap alone: only a budget the edits share holds their sum.
  const session = parseLines(
    Array.from({ length: 200 }, (_, i) =>
      editLine(`a${i}`, i, "a\n".repeat(500), "b\n".repeat(500)),
    ),
  );

  const started = performance.now();
  const messages = transcriptMessages(session);

  assert.ok(performance.now() - started < 5000);
  assert.equal(messages.length, 200);
  assert.ok(messages.every((message) => message.diff?.truncated === 1_001 - 80));
});

test("the diff budget is the page's, not each session's", () => {
  const session = (id: string, seconds: number, lines: string[]) => ({
    id,
    claudeSessionId: id,
    agent: "claude",
    startedAt: new Date(Date.parse(START) + seconds * 1000),
    endedAt: new Date(Date.parse(START) + (seconds + 1) * 1000),
    parsed: parseLines(lines),
  });
  const report = buildReportView({
    analysisId: "an2",
    repoFullName: "acme/api",
    prNumber: 7,
    prTitle: "Budget",
    signals: [],
    tokens: 0,
    sessions: [
      session("s1", 0, [editLine("a1", 0, "a\n".repeat(12_000), "b\n".repeat(12_000))]),
      session("s2", 10, [editLine("a2", 10, "same\nold\n", "same\nnew\n")]),
    ],
  });

  // Still a correct record of the edit, only no longer the shortest one.
  assert.deepEqual(report.transcript.at(-1)?.diff?.lines, [
    { kind: "meta", text: "@@ -1,2 +1,2 @@" },
    { kind: "del", oldNum: 1, text: "same" },
    { kind: "del", oldNum: 2, text: "old" },
    { kind: "add", newNum: 1, text: "same" },
    { kind: "add", newNum: 2, text: "new" },
  ]);
});

test("a tool call without a path has no diff", () => {
  assert.equal(
    diffOfEdit(editUse({ old_string: "a", new_string: "b" })),
    undefined,
  );
});

test("the feed opens at zero, however late the first node sits after the recorded start", () => {
  const lines = [
    // Bookkeeping ahead of the first act. The feed renders none of it, so its
    // time must not become the origin the reader is shown.
    JSON.stringify({
      type: "file-history-snapshot",
      uuid: "h1",
      timestamp: at(0),
      snapshot: {},
    }),
    user("u1", 288, "Add a rate limiter."),
    // A record whose clock is missing: it keeps its place in transcript order
    // rather than being thrown to the top of the feed.
    JSON.stringify({
      type: "assistant",
      uuid: "a1",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "On it." }],
      },
    }),
    assistant("a2", 348, [use("t1", "Read", { file_path: "src/gateway.ts" })]),
  ];

  const report = buildReportView({
    analysisId: "an3",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: null,
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 348_000),
        parsed: parseLines(lines),
      },
    ],
  });

  const times = report.sessions[0]!.items.flatMap((item) =>
    item.type === "group" ? item.items.map((node) => node.t) : [item.t],
  );

  assert.deepEqual(times, [0, 60], "the feed opens on its own first node");
  // The origin the page prints is that node, not the row's recorded start.
  assert.equal(report.sessions[0]!.startedAt, at(288));

  // Before the shift, the untimed record sits with the one above it rather than
  // at the session's start.
  assert.deepEqual(
    feedNodes(parseLines(lines), Date.parse(START)).map((node) => node.t),
    [288, 288, 348],
  );
});

function readUse(
  result: Partial<ToolUse["result"]> & { text: string },
): ToolUse {
  return {
    id: "t1",
    name: "Read",
    input: { file_path: "src/a.ts" },
    recordIndex: 0,
    isSidechain: false,
    result: { recordIndex: 1, isError: false, interrupted: false, ...result },
  };
}

test("a read keeps the file's own line numbers and drops the agent's gutter", () => {
  const code = codeOfRead(
    readUse({ text: "   10\tdef total():\n   11\t    return 1\n" }),
  );

  assert.ok(code);
  assert.deepEqual(code.lines, [
    { num: 10, text: "def total():" },
    { num: 11, text: "    return 1" },
  ]);
});

test("a file whose own lines start with digits is not mistaken for a gutter", () => {
  const code = codeOfRead(readUse({ text: "alpha\n2\tbeta\ngamma" }));

  assert.ok(code);
  assert.deepEqual(
    code.lines.map((l) => l.text),
    ["alpha", "2\tbeta", "gamma"],
  );
});

test("a long read is cut and says how much it cut", () => {
  const text = Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n");

  const code = codeOfRead(readUse({ text }));

  assert.ok(code);
  assert.equal(code.lines.length, 200);
  assert.equal(code.truncated, 50);
});

test("a read of millions of lines is counted past what it shows, not held", () => {
  // Under 90 KB of an upload. Held line by line this ends the process, the
  // queue and every other request with it.
  const total = 12_000_000;
  const [message] = transcriptMessages(
    parseLines([
      assistant("a1", 0, [use("t1", "Read", { file_path: "src/a.ts" })]),
      toolResult("r1", 1, "t1", "7\t\n".repeat(total)),
    ]),
  );

  assert.equal(message?.lines, total + 1);
  assert.equal(message?.code?.lines.length, 200);
  assert.equal(message?.code?.truncated, total - 200);
  assert.deepEqual(message?.code?.lines[0], { num: 7, text: "" });
});

test("a gutter is judged on all of a read, not on the lines it shows", () => {
  const numbered = Array.from({ length: 250 }, (_, i) => `${i + 1}\tline`);
  const plain = Array.from({ length: 300 }, () => "line");

  const code = codeOfRead(readUse({ text: [...numbered, ...plain].join("\n") }));

  assert.deepEqual(code?.lines[0], { num: 1, text: "1\tline" });
  assert.equal(code?.truncated, 350);
});

test("a bash call carries its command apart from its output, and says it failed", () => {
  const session = parseLines([
    assistant("a1", 0, [use("t1", "Bash", { command: "npm test" })]),
    JSON.stringify({
      type: "user",
      uuid: "r1",
      timestamp: at(1),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            is_error: true,
            content: "FAILED test_rounding",
          },
        ],
      },
    }),
  ]);

  const [message] = transcriptMessages(session);

  assert.equal(message?.command, "npm test");
  assert.equal(message?.content, "FAILED test_rounding");
  assert.equal(message?.failed, true);
  assert.equal(message?.code, undefined);
});

test("a PowerShell call carries its command the way a bash call does", () => {
  const session = parseLines([
    assistant("a1", 0, [use("t1", "PowerShell", { command: "npm test" })]),
    toolResult("r1", 1, "t1", "done"),
  ]);

  const [message] = transcriptMessages(session);
  assert.equal(message?.command, "npm test");
  assert.equal(message?.content, "done");
});

test("a read becomes a code block instead of output text", () => {
  const session = parseLines([
    assistant("a1", 0, [use("t1", "Read", { file_path: "src/a.ts" })]),
    toolResult("r1", 1, "t1", "const a = 1"),
  ]);

  const [message] = transcriptMessages(session);

  assert.equal(message?.content, "");
  assert.deepEqual(message?.code?.lines, [{ num: 1, text: "const a = 1" }]);
});

test("a read that failed shows its error rather than pretending to be code", () => {
  const session = parseLines([
    assistant("a1", 0, [use("t1", "Read", { file_path: "src/a.ts" })]),
    JSON.stringify({
      type: "user",
      uuid: "r1",
      timestamp: at(1),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            is_error: true,
            content: "ENOENT: no such file",
          },
        ],
      },
    }),
  ]);

  const [message] = transcriptMessages(session);

  assert.equal(message?.code, undefined);
  assert.equal(message?.failed, true);
  assert.equal(message?.content, "ENOENT: no such file");
});

test("the row budget is spent on rows, and every session keeps its share", () => {
  // One turn per second: a user turn stands alone, so each is its own row.
  const turns = (prefix: string, count: number, from: number): string[] =>
    Array.from({ length: count }, (_, n) =>
      user(`${prefix}${n}`, from + n, `Turn ${n}.`),
    );

  const long = turns("l", 2_100, 0);
  const tail = turns("t", 3, 10_000);

  const report = buildReportView({
    analysisId: "an2",
    repoFullName: "acme/api",
    prNumber: 7,
    prTitle: "Long run",
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 2_100_000),
        parsed: parseLines(long),
      },
      {
        id: "s2",
        claudeSessionId: "sess-2",
        agent: "claude",
        startedAt: new Date(Date.parse(START) + 10_000_000),
        endedAt: new Date(Date.parse(START) + 10_003_000),
        parsed: parseLines(tail),
      },
    ],
  });

  const [first, second] = report.sessions;
  // The first session cannot eat the page: the second is owed half of it.
  assert.equal(first!.items.length, 1_000);
  // What the tail session actually has, not what the budget had left over.
  assert.equal(second!.items.length, 3);
});

test("the report page carries no path from the developer's machine", () => {
  // The page is public by link, so this is the widest of the three audiences.
  // Masking happens once, where a transcript leaves storage
  // (`storage.ts:readTranscript`), and everything the page builds is downstream
  // of it — the hover path, the diff header, the code header, a command and its
  // output alike.
  const cwd = "/home/alice/work/isy";
  const raw = [
    JSON.stringify({
      type: "assistant",
      uuid: "m1",
      cwd,
      timestamp: at(1),
      message: {
        role: "assistant",
        content: [use("t1", "Read", { file_path: `${cwd}/src/auth.ts` })],
      },
    }),
    toolResult("m2", 2, "t1", "     1\tconst x = 1;"),
    JSON.stringify({
      type: "assistant",
      uuid: "m3",
      timestamp: at(4),
      message: {
        role: "assistant",
        content: [
          use("t2", "Edit", {
            file_path: `${cwd}/src/auth.ts`,
            old_string: "const x = 1;",
            new_string: "const x = 2;",
          }),
        ],
      },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "m4",
      timestamp: at(6),
      message: {
        role: "assistant",
        content: [use("t3", "Bash", { command: `cd ${cwd} && npm test` })],
      },
    }),
    toolResult("m5", 8, "t3", `FAIL ${cwd}/src/auth.test.ts:12:3`),
  ].join("\n");

  const report = buildReportView({
    analysisId: "an1",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: "Auth",
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 8_000),
        parsed: parseLines(maskTranscript(raw).split("\n")),
      },
    ],
  });

  assert.doesNotMatch(JSON.stringify(report), /\/home\/|\/Users\/|C:\\\\Users/);

  const node = report.sessions[0]!.items.flatMap((item) =>
    item.type === "group" ? item.items : item.type === "node" ? [item] : [],
  ).find((item) => item.label.startsWith("Reading"));
  assert.equal(node?.label, "Reading src/auth.ts");
  assert.equal(node?.path, undefined, "the label already shows the whole path");

  const command = report.transcript.find((message) => message.command);
  assert.equal(command?.command, "cd . && npm test");
});

test("a moment the transcript recorded twice is one row, not two", () => {
  // A turn, and the same turn grafted back into the file further down: same
  // call ids, same words, same clock. What a rewind's discarded branch, a
  // resumed session's copied history and a double-writing agent log all leave.
  const turn = [
    user("u1", 0, "Run the tests."),
    assistant("a1", 4, [{ type: "text", text: "Running them now." }]),
    assistant("a2", 6, [use("t1", "Bash", { command: "npm test" })]),
    toolResult("r1", 8, "t1", "ok"),
    assistant("a3", 10, [use("t2", "Bash", { command: "npm run lint" })]),
    toolResult("r2", 12, "t2", "ok"),
  ];
  const session = parseLines([...turn, ...turn]);

  assert.deepEqual(
    feedNodes(session, Date.parse(START)).map((node) => node.label),
    ["User message", "Assistant message", "npm test", "npm run lint"],
  );
  // The drawer walks the same list, or a row would open the wrong message.
  assert.deepEqual(
    transcriptMessages(session).map(
      (message) => message.toolName ?? message.role,
    ),
    ["user", "assistant", "Bash", "Bash"],
  );
});

test("work that really happened twice keeps both rows", () => {
  const session = parseLines([
    user("u1", 0, "Try again."),
    // The same command, run a second time: a call of its own, with its own id.
    assistant("a1", 4, [use("t1", "Bash", { command: "npm test" })]),
    toolResult("r1", 6, "t1", "1 failing"),
    assistant("a2", 10, [use("t2", "Bash", { command: "npm test" })]),
    toolResult("r2", 12, "t2", "ok"),
    // The same words, said again later.
    assistant("a3", 20, [{ type: "text", text: "Done." }]),
    assistant("a4", 30, [{ type: "text", text: "Done." }]),
  ]);

  assert.deepEqual(
    feedNodes(session, Date.parse(START)).map((node) => node.label),
    [
      "User message",
      "npm test",
      "npm test",
      "Assistant message",
      "Assistant message",
    ],
  );
});

test("a duplicated transcript does not double the iteration count", () => {
  const turn = [
    user("u1", 0, "Ship it."),
    assistant("a1", 4, [use("t1", "Bash", { command: "npm test" })]),
    toolResult("r1", 6, "t1", "ok"),
  ];

  const report = buildReportView({
    analysisId: "an3",
    repoFullName: "acme/api",
    prNumber: 9,
    prTitle: "Twice",
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 6_000),
        parsed: parseLines([...turn, ...turn]),
      },
    ],
  });

  assert.equal(report.friction?.iterations, 1);
});

test("a section names the session's own model, not a subagent's or a made-up one", () => {
  const record = (uuid: string, model: string, extra: object = {}) =>
    JSON.stringify({
      type: "assistant",
      uuid,
      timestamp: at(4),
      message: { role: "assistant", model, content: [{ type: "text", text: "ok" }] },
      ...extra,
    });

  const report = buildReportView({
    analysisId: "an5",
    repoFullName: "acme/api",
    prNumber: 10,
    prTitle: "Models",
    signals: [],
    tokens: 0,
    sessions: [
      {
        id: "s1",
        claudeSessionId: "sess-1",
        agent: "claude",
        startedAt: new Date(START),
        endedAt: new Date(Date.parse(START) + 6_000),
        parsed: parseLines([
          // A subagent spliced in ahead of the session's first reply, and a
          // message Claude Code wrote itself after an interrupted turn.
          record("s1", "claude-haiku-4-5-20251001", { isSidechain: true }),
          record("x1", "<synthetic>"),
          record("m1", "claude-opus-5-5"),
        ]),
      },
      {
        id: "s2",
        claudeSessionId: "sess-2",
        agent: "claude",
        startedAt: new Date(Date.parse(START) + 60_000),
        endedAt: new Date(Date.parse(START) + 66_000),
        parsed: parseLines([record("s2", "claude-haiku-4-5-20251001", { isSidechain: true })]),
      },
    ],
  });

  assert.deepEqual(report.sessions.map((section) => section.model), ["Opus 5.5", "Haiku 4.5"]);
});

test("a Claude Code 2.1 subagent call is a delegation, not bookkeeping", () => {
  const session = parseLines([
    assistant("a1", 0, [use("t1", "Agent", { description: "Fix the limiter", prompt: "fix" })]),
    toolResult("r1", 5, "t1", "done"),
  ]);
  const [node] = feedNodes(session, Date.parse(START));
  assert.equal(node?.kind, "delegate");
});

test("the drawer says a prompt happened without quoting it", () => {
  const session = parseLines([
    user("u1", 0, "fix the payment rounding for ACME before Friday"),
    assistant("a1", 1, [{ type: "text", text: "Looking at the rounding test." }]),
  ]);

  const [prompt, answer] = transcriptMessages(session);
  assert.equal(prompt?.role, "user");
  assert.doesNotMatch(prompt?.content ?? "", /ACME/);
  assert.equal(answer?.content, "Looking at the rounding test.");
});

test("what the developer typed into a tool is not quoted either", () => {
  const session = parseLines([
    assistant("a1", 0, [
      use("t1", "AskUserQuestion", { questions: [] }),
      use("t2", "Bash", { command: "rm -rf dist" }),
      use("t3", "request_user_input", { questions: [] }),
    ]),
    toolResult("r1", 1, "t1", 'User has answered your questions: "Which DB?"="the ACME replica"'),
    toolResult(
      "r2",
      2,
      "t2",
      "The user doesn't want to proceed with this tool use. To tell you how to proceed, the user said:\nnot on the ACME box",
    ),
    // Codex's way of asking: its output is the answer as typed.
    toolResult("r3", 3, "t3", '{"answers":{"db":{"answers":["the ACME replica"]}}}'),
  ]);

  const [asked, denied, codexAsked] = transcriptMessages(session);
  assert.doesNotMatch(asked?.content ?? "", /ACME/);
  assert.ok(codexAsked);
  assert.doesNotMatch(codexAsked.content, /ACME/);
  assert.match(denied?.content ?? "", /^The user doesn't want to proceed/);
  assert.doesNotMatch(denied?.content ?? "", /ACME/);
});

test("harness records are neither feed nodes nor drawer messages", () => {
  const meta = (uuid: string, extra: Record<string, unknown>) =>
    JSON.stringify({
      type: "user",
      uuid,
      timestamp: at(1),
      message: { role: "user", content: [{ type: "text", text: "Base directory for this skill: ~/x" }] },
      ...extra,
    });
  const session = parseLines([
    user("u1", 0, "go"),
    meta("m1", { isMeta: true }),
    meta("m2", { isCompactSummary: true }),
    // Older clients uploaded request records whole; any type outside the
    // conversation stays out, whatever blocks it carries.
    JSON.stringify({
      type: "progress",
      uuid: "p1",
      timestamp: at(2),
      message: { role: "user", content: [{ type: "text", text: "# CLAUDE.md" }] },
    }),
    assistant("a1", 3, [{ type: "text", text: "done" }]),
  ]);

  assert.deepEqual(
    transcriptMessages(session).map((message) => message.role),
    ["user", "assistant"],
  );
  assert.equal(feedNodes(session, Date.parse(START)).length, 2);
});

test("a run with no verdict carries no score: no signals would read as the clean band", () => {
  const report = buildReportView({
    analysisId: "an1",
    repoFullName: "acme/api",
    prNumber: 42,
    prTitle: null,
    signals: [],
    tokens: 0,
    noVerdict: "error",
    sessions: [],
  });

  assert.equal(report.friction, null);
  assert.equal(report.noVerdict, "error");
});

test("Claude Code's wrappers round a big or refused result are not shown as output", () => {
  const messages = transcriptMessages(
    parseLines([
      assistant("a1", 0, [use("t1", "Bash", { command: "cat big.log" }), use("t2", "Bash", { command: "rm -rf x" })]),
      toolResult("r1", 1, "t1", "<persisted-output>\nOutput too large (339KB).\n\nPreview (first 2KB):\nline 1\n</persisted-output>"),
      toolResult("r2", 2, "t2", "<tool_use_error>Permission denied</tool_use_error>"),
    ]),
  );

  const tools = messages.filter((message) => message.role === "tool");
  assert.equal(tools[0]?.content, "Output too large (339KB).\n\nPreview (first 2KB):\nline 1");
  assert.equal(tools[1]?.content, "Permission denied");
});
