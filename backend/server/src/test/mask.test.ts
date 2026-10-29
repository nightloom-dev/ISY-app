import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLines } from "isy/parser";
import { maskSignal, maskText, maskTranscript } from "../mask.js";
import type { Signal } from "../stage2.js";

const CWD = "/home/alice/work/isy";

function transcript(...records: unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join("\n");
}

function edit(uuid: string, filePath: string): unknown {
  return {
    type: "assistant",
    uuid,
    cwd: CWD,
    timestamp: "2026-08-22T09:00:00.000Z",
    message: {
      role: "assistant",
      content: [
        { type: "tool_use", id: "t1", name: "Edit", input: { file_path: filePath } },
      ],
    },
  };
}

test("a stored transcript comes back with its paths repository-relative", () => {
  const masked = maskTranscript(transcript(edit("u1", `${CWD}/src/a.ts`)));
  const session = parseLines(masked.split("\n"));

  assert.equal(session.meta.cwd, ".");
  assert.equal(session.toolUses[0]!.input.file_path, "src/a.ts");
});

test("the root is learned from the transcript, not from the server's own machine", () => {
  // The first record names the working directory; later ones need not, and the
  // rest of the session is still relativised against it.
  const masked = maskTranscript(
    transcript(edit("u1", `${CWD}/src/a.ts`), {
      type: "assistant",
      uuid: "u2",
      message: {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "t2",
            name: "Bash",
            input: { command: `cd ${CWD} && npm test 2>&1 | tail -3` },
          },
        ],
      },
    }),
  );

  const session = parseLines(masked.split("\n"));
  assert.equal(session.toolUses[1]!.input.command, "cd . && npm test 2>&1 | tail -3");
});

test("a Windows path is not read as a network share on the way through JSON", () => {
  // In JSON the path is `C:\\Users\\alice\\…`, and a matcher run over the text
  // rather than over the parsed values would see `\\Users` and call it a host.
  const masked = maskTranscript(
    transcript(edit("u1", "C:\\Users\\alice\\proj\\src\\a.ts")),
  );

  const session = parseLines(masked.split("\n"));
  assert.equal(session.toolUses[0]!.input.file_path, "~\\proj\\src\\a.ts");
  assert.doesNotMatch(masked, /ISY_REDACTED:host/);
});

test("a tool result keeps its shape while losing the machine", () => {
  const raw = transcript({
    type: "user",
    uuid: "u1",
    cwd: CWD,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: "t1", content: `read ${CWD}/src/a.ts` }],
    },
    toolUseResult: { filePath: `${CWD}/src/a.ts`, numLines: 12 },
  });

  const record = JSON.parse(maskTranscript(raw)) as {
    message: { content: { content: string }[] };
    toolUseResult: { filePath: string; numLines: number };
  };

  assert.equal(record.message.content[0]!.content, "read src/a.ts");
  assert.equal(record.toolUseResult.filePath, "src/a.ts");
  assert.equal(record.toolUseResult.numLines, 12);
});

test("a line that is not a record is still a line that can name a path", () => {
  assert.equal(maskTranscript("not json /home/alice/.netrc"), "not json ~/.netrc");
});

test("masking a transcript the client already masked changes nothing", () => {
  const once = maskTranscript(transcript(edit("u1", `${CWD}/src/a.ts`)));
  assert.equal(maskTranscript(once), once);
});

test("nothing a transcript carries survives as a home directory", () => {
  const masked = maskTranscript(
    transcript(
      edit("u1", `${CWD}/src/a.ts`),
      edit("u2", "/Users/bob/other/b.ts"),
      {
        type: "user",
        uuid: "u3",
        message: {
          role: "user",
          content: `stack at ${CWD}/src/a.ts:12:3, cache in /home/alice/.cache/npm`,
        },
      },
    ),
  );

  assert.doesNotMatch(masked, /\/home\/|\/Users\/|C:\\\\Users\\\\/);
});

test("a path the model wrote is masked wherever the signal is read", () => {
  const signal = {
    files: ["/home/alice/work/isy/src/a.ts", "src/b.ts"],
    title: "Fix in /home/alice/work/isy/src/a.ts never ran",
    body: "Nothing ran after the edit to /home/alice/work/isy/src/a.ts.",
  } as Signal;

  const masked = maskSignal(signal);
  assert.deepEqual(masked.files, ["~/work/isy/src/a.ts", "src/b.ts"]);
  assert.equal(masked.title, "Fix in ~/work/isy/src/a.ts never ran");
  assert.equal(masked.body, "Nothing ran after the edit to ~/work/isy/src/a.ts.");
  assert.equal(maskText("/Users/bob/x.ts"), "~/x.ts");
});

test("a trail step keeps the command and loses the machine", () => {
  const signal = {
    files: ["src/a.ts"],
    title: "t",
    body: "b",
    evidence: {
      anchorIndex: 3,
      omitted: 0,
      steps: [{ i: 3, tool: "Bash", detail: "cd /home/alice/work/isy && npm test" }],
    },
  } as Signal;

  assert.equal(
    maskSignal(signal).evidence!.steps[0]!.detail,
    "cd ~/work/isy && npm test",
  );
});

test("a signal with nothing to mask comes back unchanged", () => {
  const signal = { files: ["src/a.ts"], title: "t", body: "b" } as Signal;
  assert.deepEqual(maskSignal(signal), signal);
});

test("a signal stored by an older build is masked, not thrown at", () => {
  // `Analysis.signals` is a JSON column: a row written before a field existed
  // still has to render a comment on the next push. The shape it comes back in
  // does not depend on whether there was anything to rewrite — a caller that
  // reads `files` must not find an array only on the signals that held a path.
  const partial = { category: "known_gap", severity: "low" } as unknown as Signal;
  assert.doesNotThrow(() => maskSignal(partial));
  assert.deepEqual(maskSignal(partial).files, []);
  assert.equal(maskSignal(partial).category, "known_gap");
});

test("a file is masked as a path, not as prose that may hold one", () => {
  // Free text ends a path at the first space; a name can have one in it.
  const signal = { files: ["/home/alice/My Notes/a.md"], title: "t", body: "b" } as Signal;
  assert.deepEqual(maskSignal(signal).files, ["~/My Notes/a.md"]);
});

test("a list of paths is masked as a list of paths", () => {
  // `PATH_KEYS` names the key, and the key has to survive the array or every
  // entry is read as prose and cut at its first space.
  const masked = maskTranscript(
    JSON.stringify({ type: "user", uuid: "u1", cwd: CWD, paths: [`${CWD}/My Notes/a.md`] }),
  );
  assert.deepEqual((JSON.parse(masked) as { paths: string[] }).paths, ["My Notes/a.md"]);
});

test("a transcript an older client uploaded comes out under the current rules", () => {
  const raw = transcript(
    {
      type: "api-request",
      sessionId: "s1",
      params: { safeguards: [{ type: "classifier", classifier_context: "User: alice. Home: /home/alice" }] },
    },
    {
      type: "user",
      uuid: "u1",
      cwd: CWD,
      timestamp: "2026-08-22T09:00:01.000Z",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: "STRIPE_KEY=sk_live_FAKEFAKEFAKEFAKE0000" }],
      },
    },
  );

  const masked = maskTranscript(raw);

  assert.ok(!masked.includes("sk_live_FAKEFAKEFAKEFAKE0000"));
  assert.ok(!masked.includes("alice"));
  assert.equal(parseLines(masked.split("\n")).records.length, 2);
});

test("a token the model copied into a note is cut", () => {
  const detail = maskText("curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456' /api");
  assert.ok(!detail.includes("abcdefghijklmnopqrstuvwxyz123456"));
});
