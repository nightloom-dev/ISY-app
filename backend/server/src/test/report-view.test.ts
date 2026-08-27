import assert from "node:assert/strict";
import test from "node:test";

import type { ToolUse } from "isy/types";
import { diffOfEdit } from "../report-view.js";

function use(input: Record<string, unknown>, name = "Edit"): ToolUse {
  return { id: "t1", name, input, recordIndex: 0, isSidechain: false };
}

/** The 30-line function an edit renames one call inside of. */
const BODY = Array.from({ length: 30 }, (_, i) => `  line ${i}`).join("\n");

test("a one-line change shows the change and its context, not both whole sides", () => {
  const before = BODY;
  const after = BODY.replace("  line 15", "  line fifteen");

  const diff = diffOfEdit(use({ file_path: "src/a.ts", old_string: before, new_string: after }));

  assert.ok(diff);
  // One hunk header, three lines of context either side, one `-` and one `+`.
  assert.equal(diff.lines.length, 9);
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "del").map((l) => l.text),
    ["  line 15"]
  );
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "add").map((l) => l.text),
    ["  line fifteen"]
  );
  assert.equal(diff.truncated, undefined);
});

test("the hunk header carries real ranges and the lines carry both numbers", () => {
  const diff = diffOfEdit(
    use({ file_path: "src/a.ts", old_string: "a\nb\nc", new_string: "a\nB\nc" })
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
  const diff = diffOfEdit(use({ file_path: "src/a.ts", old_string: "x", new_string: "y" }));
  assert.ok(diff);
  for (const line of diff.lines) {
    if (line.kind === "meta") continue;
    assert.ok(!line.text.startsWith("+") && !line.text.startsWith("-"), line.text);
  }
});

test("a Write is one addition, since there is nothing it replaced", () => {
  const diff = diffOfEdit(use({ file_path: "src/a.ts", content: "one\ntwo" }, "Write"));

  assert.ok(diff);
  assert.equal(diff.lines.filter((l) => l.kind === "del").length, 0);
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "add").map((l) => l.text),
    ["one", "two"]
  );
});

test("a MultiEdit renders every pair it carried", () => {
  const diff = diffOfEdit(
    use(
      {
        file_path: "src/a.ts",
        edits: [
          { old_string: "alpha", new_string: "ALPHA" },
          { old_string: "beta", new_string: "BETA" },
        ],
      },
      "MultiEdit"
    )
  );

  assert.ok(diff);
  assert.deepEqual(
    diff.lines.filter((l) => l.kind === "add").map((l) => l.text),
    ["ALPHA", "BETA"]
  );
  assert.equal(diff.lines.filter((l) => l.kind === "meta").length, 2);
});

test("a long diff is cut and says how much it cut", () => {
  const after = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");

  const diff = diffOfEdit(use({ file_path: "src/a.ts", content: after }, "Write"));

  assert.ok(diff);
  assert.equal(diff.lines.length, 80);
  assert.equal(diff.truncated, 121); // 1 hunk header + 200 lines, less the 80 kept.
});

test("an edit that changed nothing has no diff at all", () => {
  assert.equal(
    diffOfEdit(use({ file_path: "src/a.ts", old_string: "same", new_string: "same" })),
    undefined
  );
});

test("a tool call without a path has no diff", () => {
  assert.equal(diffOfEdit(use({ old_string: "a", new_string: "b" })), undefined);
});
