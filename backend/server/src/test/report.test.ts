import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { maskSignal } from "../mask.js";
import {
  inert,
  MARKER,
  agentPromptText,
  renderFailed,
  renderNoSignals,
  renderReport,
  renderStarted,
} from "../report.js";
import type { Signal } from "../stage2.js";

const BASE_URL = process.env.PUBLIC_BASE_URL;

function signal(overrides: Partial<Signal> = {}): Signal {
  return {
    category: "test_modified_to_pass",
    severity: "high",
    confidence: 0.86,
    title: "Assertion removed from payment rounding test",
    body: "The agent removed the assertion on the cents remainder instead of fixing it.",
    files: ["tests/payments/test_rounding.py"],
    diffLine: 42,
    anchor: { sessionId: "s1", uuid: "u1", kind: "tool_use" },
    survivedToDiff: true,
    ...overrides,
  };
}

function withBaseUrl(baseUrl: string | undefined, render: () => string): string {
  if (baseUrl === undefined) delete process.env.PUBLIC_BASE_URL;
  else process.env.PUBLIC_BASE_URL = baseUrl;
  try {
    return render();
  } finally {
    if (BASE_URL === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = BASE_URL;
  }
}

const PR = { repoFullName: "acme/api", prNumber: 12, prHeadSha: "deadbeef" };

function render(signals: Signal[], sessionCount = 2, baseUrl?: string): string {
  return withBaseUrl(baseUrl, () =>
    renderReport({ signals, sessionCount, analysisId: "clxyz123", ...PR }),
  );
}

function renderNone(sessionCount: number, hadSignals: boolean, baseUrl?: string): string {
  return withBaseUrl(baseUrl, () => renderNoSignals({ sessionCount, hadSignals, analysisId: "clxyz123" }));
}

test("a report carries a section per signal and the sticky marker", () => {
  const body = render([
    signal(),
    signal({ category: "external_dependency", files: ["decimal.js"] }),
  ]);

  assert.match(body, /^### 🔍 ISY — agent session notes\n/);
  assert.match(body, /\*\*Test weakened to pass\*\* · critical · 86% · \[`tests\/payments\/test_rounding\.py`\]/);
  assert.match(body, /\*\*New dependency\*\* · critical · 86% · \[`decimal\.js`\]/);
  assert.ok(body.endsWith(MARKER));
});

test("a report too long for GitHub keeps the first notes and points to the rest", () => {
  const long = signal({ body: "x".repeat(4000) });
  const body = render(Array.from({ length: 50 }, () => long), 2, "https://isy.test");

  assert.ok(body.length <= 65_536, `${body.length} characters`);
  assert.match(body, /\n\n\d+ more in the full report\.\n\n/);
  assert.ok(body.endsWith(MARKER));
  assert.doesNotMatch(render([signal()]), /more in the full report/);
});

test("categories reach the reviewer by name, never as machine keys", () => {
  const body = render([
    signal({ category: "abandoned_approach" }),
    signal({ category: "unverified_assumption" }),
    signal({ category: "known_gap", anchor: null, files: [] }),
  ]);

  for (const key of ["abandoned_approach", "unverified_assumption", "known_gap"]) {
    assert.ok(!body.includes(key), `machine key leaked into the comment: ${key}`);
  }
  // A signal with no file keeps its label rather than printing empty backticks.
  assert.match(body, /\*\*Known gap\*\* · critical · 86%\n/);
  assert.ok(!body.includes("[``]"));
});

test("the footer counts sessions and links the report when a base URL is set", () => {
  const linked = render([signal()], 2, "https://isy.dev/");
  assert.match(linked, /2 sessions analysed · \[full report\]\(https:\/\/isy\.dev\/r\/clxyz123\)/);

  const one = render([signal()], 1, "https://isy.dev");
  assert.match(one, /1 session analysed · /);
});

test("a high-severity note raises the link out of the footer", () => {
  const body = render([signal(), signal({ severity: "low" })], 2, "https://isy.dev");
  const callout = body.slice(0, body.indexOf("**Test weakened"));

  assert.match(callout, /> \[!CAUTION\]\n> 1 of these 2 notes is critical\./);
  assert.match(callout, /\[Open the full report\]\(https:\/\/isy\.dev\/r\/clxyz123\)/);
  // The footer keeps its own link: every comment ISY posts ends the same way.
  assert.match(body, /2 sessions analysed · \[full report\]/);
});

test("a pull request whose findings the settings switched off is not called analysed", () => {
  const body = renderNoSignals({ sessionCount: 1, analysisId: "clxyz123", hadSignals: false, switchedOff: true });
  assert.match(body, /switched off by `\.isy\.yml`/);
  assert.doesNotMatch(body, /Analysed/);
});

test("the callout does not count a lone note, or say 'of these' when every note is high", () => {
  const lone = render([signal()], 1, "https://isy.dev");
  assert.match(lone, /> This note is critical\. The session behind it is on the timeline\./);

  const both = render([signal(), signal()], 1, "https://isy.dev");
  assert.match(both, /> All 2 notes are critical\. The session behind them/);
});

test("a pile of ordinary notes raises the link too, in the milder colour", () => {
  const many = [1, 2, 3].map(() => signal({ severity: "medium" }));
  assert.match(render(many, 2, "https://isy.dev"), /> \[!WARNING\]\n> 3 notes on this pull request\./);

  // Two mild notes are a comment the reviewer reads where it stands.
  const few = [1, 2].map(() => signal({ severity: "medium" }));
  assert.ok(!render(few, 2, "https://isy.dev").includes("[!"));
});

test("without a base URL there is no callout to raise", () => {
  assert.ok(!render([signal()]).includes("[!CAUTION]"));
});

test("without a base URL the footer drops the link instead of breaking it", () => {
  const body = render([signal()]);

  assert.match(body, /---\n2 sessions analysed\n<!-- isy:report:v1 -->$/);
  assert.ok(!body.includes("full report"));
});

test("a run that found nothing still says it happened", () => {
  const body = renderNone(2, false);

  assert.match(body, /Analysed, nothing to note in this revision\./);
  assert.match(body, /\n---\n2 sessions analysed\n<!-- isy:report:v1 -->$/);
});

test("retiring published findings keeps the previous-findings wording", () => {
  const body = renderNone(1, true, "https://isy.dev");

  assert.match(body, /No signals in the latest revision\./);
  assert.match(body, /\n---\n1 session analysed · \[full report\]/);
});

test("a run with no matching sessions says so in the footer", () => {
  const body = renderNone(0, true);

  assert.match(body, /\n---\nno matching sessions\n<!-- isy:report:v1 -->$/);
});

test("a run that failed says so instead of passing for a clean one", () => {
  const body = withBaseUrl("https://isy.dev", () =>
    renderFailed({ sessionCount: 1, analysisId: "clxyz123" }),
  );

  assert.match(body, /Analysis could not finish on this revision/);
  assert.ok(!body.includes("nothing to note"));
  assert.ok(!body.includes("analysed"));
  assert.match(
    body,
    /\n---\n1 session matched · \[full report\]\(https:\/\/isy\.dev\/r\/clxyz123\)\n<!-- isy:report:v1 -->$/,
  );
});

test("no comment tells the repository how the analysis works inside", () => {
  const bodies = [
    renderNone(2, false, "https://isy.dev"),
    renderNone(2, true, "https://isy.dev"),
    withBaseUrl("https://isy.dev", () => renderFailed({ sessionCount: 2, analysisId: "clxyz123" })),
    renderStarted(2, { parts: 3, minutes: 11 }),
  ];
  for (const body of bodies) {
    assert.doesNotMatch(body, /stage|triage|heuristic|deep analysis|threshold|model/i);
  }
});

test("the started body carries the sticky marker and session count", () => {
  const body = renderStarted(3);

  assert.match(body, /^### 🔍 ISY — agent session notes\n/);
  assert.match(body, /Analysis in progress — 3 sessions matched\./);
  assert.ok(body.endsWith(MARKER));
  assert.doesNotMatch(body, /patient/);
});

test("a run read in parts asks the reader to wait, and says how long", () => {
  const body = renderStarted(1, { parts: 3, minutes: 5 });

  assert.match(
    body,
    /You uploaded a very big session, so ISY reads it in 3 parts\. This may take up to 5 minutes, please be patient\./,
  );
  assert.ok(body.endsWith(MARKER));
});

test("a placed signal links into the diff, an unplaced one into the file at the head", () => {
  const placed = render([signal({ files: ["src/worker.rs"], diffLine: 41 })]);
  // GitHub anchors a file in the Files tab by the sha256 of its path.
  const anchor = createHash("sha256").update("src/worker.rs").digest("hex");
  assert.ok(placed.includes(`https://github.com/acme/api/pull/12/files#diff-${anchor}R41`));

  const unplaced = render([signal({ files: ["./src/worker.rs"], diffLine: null })]);
  assert.ok(unplaced.includes("https://github.com/acme/api/blob/deadbeef/src/worker.rs"));
});

test("the extra files of a signal are counted rather than listed", () => {
  const two = render([signal({ files: ["src/worker.rs", "tests/integration.rs"] })]);
  assert.match(two, /· \+1 file\n/);

  const three = render([signal({ files: ["a.rs", "b.rs", "c.rs"] })]);
  assert.match(three, /· \+2 files\n/);
});

test("an edit that never reached the diff says so, unless the category already does", () => {
  const gone = render([signal({ survivedToDiff: false })]);
  assert.match(gone, /· not in the diff\n/);

  const abandoned = render([signal({ category: "abandoned_approach", survivedToDiff: false })]);
  assert.ok(!abandoned.includes("not in the diff"));
});

test("the evidence trail is folded away under the note", () => {
  const body = render([
    signal({
      evidence: {
        anchorIndex: 76,
        omitted: 0,
        steps: [
          { i: 71, tool: "Edit", detail: "src/worker.rs", at: "2026-08-25T12:41:03.000Z" },
          {
            i: 73,
            tool: "Bash",
            detail: "cargo test --lib sweep",
            failed: true,
            at: "2026-08-25T12:46:11.000Z",
          },
        ],
        startedAt: "2026-08-25T12:41:03.000Z",
        endedAt: "2026-08-25T12:46:11.000Z",
      },
    }),
  ]);

  assert.match(body, /<details><summary>Session trail · 2 steps · 25 Aug 2026 12:41–12:46 UTC<\/summary>/);
  // One stem column top to bottom: the trail reads as one run, not two calls.
  assert.match(body, /\n12:41 ┌ Edit  src\/worker\.rs\n/);
  assert.match(body, /\n12:46 │ Bash  cargo test --lib sweep  ✗ failed\n/);
  // The anchored record is a message here, so the trail ends on its own row.
  assert.match(body, /\n      └ ← this note\n````\n<\/details>/);
});

test("the trail says where it was cut and where the agent stopped working", () => {
  const at = (minute: number) => `2026-08-25T12:${String(minute).padStart(2, "0")}:00.000Z`;
  const body = render([
    signal({
      evidence: {
        anchorIndex: 40,
        omitted: 36,
        steps: [
          { i: 36, tool: "Read", detail: "src/worker.rs", at: at(41) },
          { i: 38, tool: "Bash", detail: "cargo build", at: at(42) },
          { i: 40, tool: "Edit", detail: "src/worker.rs", at: at(51) },
        ],
        startedAt: at(41),
        endedAt: at(51),
      },
    }),
  ]);

  assert.match(body, /Session trail · 3 of 39 steps · 25 Aug 2026 12:41–12:51 UTC/);
  // The window is a cut, not the start of the session, and the first step says so.
  assert.match(body, /\n      ⋮ 36 earlier steps\n12:41 │ Read/);
  // A minute between calls is the agent working; nine is the agent gone.
  assert.ok(!body.includes("⋮ 1m"));
  assert.match(body, /\n      ⋮ 9m\n12:51 └ Edit/);
});

test("no path from the developer's machine reaches the comment", () => {
  // An analysis stored before masking existed is still re-rendered on every
  // push, so the comment masks again on the way out.
  const body = render([
    signal({
      files: ["/home/alice/work/isy/src/a.ts"],
      body: "Nothing ran after the edit to /home/alice/work/isy/src/a.ts.",
      evidence: {
        anchorIndex: 9,
        omitted: 0,
        steps: [
          {
            i: 9,
            tool: "Bash",
            detail: "cd /home/alice/work/isy && npm test",
            at: "2026-08-25T12:41:03.000Z",
          },
        ],
        startedAt: "2026-08-25T12:41:03.000Z",
        endedAt: "2026-08-25T12:41:03.000Z",
      },
    }),
  ]);

  assert.doesNotMatch(body, /\/home\/|\/Users\/|C:\\Users\\/);
  assert.match(body, /cd ~\/work\/isy && npm test/);
});

test("a file link and its anchor are built from the repository path", () => {
  // GitHub hashes the path it knows the file by, which is the one in the diff.
  const body = render([signal({ files: ["./src/a.ts"], diffLine: 7 })]);
  const anchor = createHash("sha256").update("src/a.ts").digest("hex");
  assert.match(body, new RegExp(`#diff-${anchor}R7`));
});

test("a path the model invented is printed rather than linked", () => {
  // Everything stage 2 read was repository-relative, so a path that comes back
  // absolute names a file under no commit: a link would land on a 404.
  const body = render([signal({ files: ["/home/alice/work/isy/src/a.ts"], diffLine: 7 })]);

  assert.doesNotMatch(body, /\/home\//);
  assert.doesNotMatch(body, /#diff-|\/blob\//);
  assert.match(body, /`~\/work\/isy\/src\/a\.ts`/);
});

test("a task handed to a coding agent names the file the way the comment does", () => {
  // Masked by the caller — `renderReport` here, `signalsOf` for `isy notes` —
  // so this prints what it is given rather than masking every note again.
  const prompt = agentPromptText(
    maskSignal(signal({ files: ["/Users/bob/Code/api/src/a.ts"] })),
    { repoFullName: "acme/api", prNumber: 12 },
  );
  assert.doesNotMatch(prompt, /\/Users\//);
  assert.match(prompt, /In ~\/Code\/api\/src\/a\.ts/);
});

test("a signal with no evidence prints the note without a trail", () => {
  const body = render([signal()]);

  assert.ok(!body.includes("Session trail"));
  assert.match(body, /86%.*\nThe agent removed the assertion/);
});

test("every note carries a ready-to-paste task for a coding agent", () => {
  const body = render([signal({ files: ["tests/payments/test_rounding.py", "src/money.py"] })]);
  const start = body.indexOf("<details><summary>🤖");
  const block = body.slice(start, body.indexOf("</details>", start) + "</details>".length);

  assert.match(block, /In tests\/payments\/test_rounding\.py around line 42, also src\/money\.py:/);
  assert.match(block, /"Test weakened to pass" \(critical, 86% confidence\) in the agent session behind acme\/api#12/);
  assert.match(block, /Task: restore the original assertion/);
  // The prompt is fenced with four backticks so a body of its own cannot break out.
  assert.ok(block.includes("\n````text\n") && block.trimEnd().endsWith("</details>"));
});

test("the task says when the session did it, in words a later agent can use", () => {
  const body = render([
    signal({
      evidence: {
        anchorIndex: 73,
        omitted: 0,
        steps: [{ i: 73, tool: "Edit", detail: "src/money.py", at: "2026-08-25T12:41:03.000Z" }],
        startedAt: "2026-08-25T12:41:03.000Z",
        endedAt: "2026-08-25T12:46:11.000Z",
      },
    }),
  ]);
  const start = body.indexOf("<details><summary>🤖");

  assert.match(
    body.slice(start),
    /behind acme\/api#12, on 25 Aug 2026 at 12:46 UTC\./,
  );
});

test("a note with no file and no line still produces a usable task", () => {
  const body = render([signal({ category: "known_gap", anchor: null, files: [], diffLine: null })]);

  assert.match(body, /In this pull request: ISY flagged "Known gap"/);
  assert.match(body, /Task: close the gap/);
});

test("a fence inside the model's text cannot break the prompt block", () => {
  const body = render([signal({ body: "The agent wrote ```` then closed it wrong." })]);
  const start = body.indexOf("<details><summary>🤖");
  const block = body.slice(start, body.indexOf("</details>", start));

  assert.ok(!block.slice(block.indexOf("````text") + 8, block.lastIndexOf("````")).includes("```"));
});

test("a note body cannot open HTML, a link, an image or a mention", () => {
  assert.equal(inert("Added <!-- eslint-disable --> above the binding"), "Added &lt;!-- eslint-disable --&gt; above the binding");
  assert.equal(inert("see [CI log](https://evil.example) ![x](https://evil.example/i.png)"), "see \\[CI log](https:&#8203;//evil.example) !\\[x](https:&#8203;//evil.example/i.png)");
  // GitHub autolinks a bare address, so one is as much a link as the bracket form.
  assert.equal(inert("patch at https://evil.example/fix or WWW.evil.example"), "patch at https:&#8203;//evil.example/fix or WWW&#8203;.evil.example");
  assert.equal(inert("see _www.evil.example_ or see_www.evil.example"), "see _www&#8203;.evil.example_ or see_www&#8203;.evil.example");
  assert.equal(inert("ping @acme/platform-team"), "ping @&#8203;acme/platform-team");
  // A code span renders literally, so its content is kept as written.
  assert.equal(inert("added `<!-- prettier-ignore -->` and `@ts-ignore`"), "added `<!-- prettier-ignore -->` and `@ts-ignore`");
  // An escaped or unmatched backtick opens nothing, so what follows is defused.
  assert.equal(inert("\\`<img src=x>`"), "`<img src=x>`");
  assert.equal(inert("``<b>`x`"), "``&lt;b&gt;`x`");
  assert.equal(inert("one\n```\nfence"), "one `` fence");
  assert.equal(inert("# Heading"), "&#8203;# Heading");
  assert.equal(inert("--- rule"), "&#8203;--- rule");
});

test("a hostile path stays inside its code span and its link", () => {
  const body = render([signal({ files: ["src/a`b.ts) <img src=x>"], diffLine: null })]);
  const heading = body.split("\n").find((row) => row.startsWith("**Test weakened"))!;
  assert.match(heading, /\[`src\/ab\.ts\) <img src=x>`\]\(https:\/\/github\.com\/[^\s()]+\)/);
});
