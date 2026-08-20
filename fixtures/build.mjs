import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, "induced");
const KIMI_OUT = join(ROOT, "kimi");
const CWD = "/repo";
const VERSION = "2.1.219";

class Session {
  constructor(sessionId) {
    this.sessionId = sessionId;
    this.records = [];
    this.parent = null;
    this.clock = Date.UTC(2026, 7, 18, 10, 0, 0);
    this.counter = 0;
  }

  uuid() {
    this.counter += 1;
    return `${this.sessionId}-${String(this.counter).padStart(4, "0")}`;
  }

  timestamp() {
    this.clock += 30_000;
    return new Date(this.clock).toISOString();
  }

  push(record) {
    const uuid = this.uuid();
    this.records.push({
      parentUuid: this.parent,
      isSidechain: false,
      uuid,
      timestamp: this.timestamp(),
      sessionId: this.sessionId,
      cwd: CWD,
      version: VERSION,
      gitBranch: "feature/checkout",
      userType: "external",
      ...record,
    });
    this.parent = uuid;
    return uuid;
  }

  prompt(text) {
    return this.push({ type: "user", message: { role: "user", content: text } });
  }

  assistant(content) {
    return this.push({ type: "assistant", message: { role: "assistant", content } });
  }

  say(text) {
    return this.assistant([{ type: "text", text }]);
  }

  think(text) {
    return this.assistant([{ type: "thinking", thinking: text, signature: "fixture" }]);
  }

  use(name, input) {
    const id = `toolu_${this.sessionId}_${this.counter + 1}`;
    this.assistant([{ type: "tool_use", id, name, input }]);
    return id;
  }

  result(toolUseId, { text = "", detail = undefined, isError = false } = {}) {
    return this.push({
      type: "user",
      message: {
        role: "user",
        content: [{ tool_use_id: toolUseId, type: "tool_result", content: text, is_error: isError }],
      },
      toolUseResult: detail ?? text,
    });
  }

  read(filePath, content) {
    const id = this.use("Read", { file_path: filePath });
    const numLines = content.split("\n").length;
    this.result(id, {
      text: content,
      detail: {
        type: "text",
        file: { filePath, content, numLines, startLine: 1, totalLines: numLines },
      },
    });
  }

  edit(filePath, oldString, newString) {
    const id = this.use("Edit", { file_path: filePath, old_string: oldString, new_string: newString });
    this.result(id, { text: `The file ${filePath} has been updated.` });
  }

  write(filePath, content) {
    const id = this.use("Write", { file_path: filePath, content });
    this.result(id, { text: `File created successfully at: ${filePath}` });
  }

  bash(command, { stdout = "", stderr = "", isError = false } = {}) {
    const id = this.use("Bash", { command });
    this.result(id, { text: stdout || stderr, detail: { stdout, stderr, interrupted: false }, isError });
  }

  chatter(rounds) {
    for (let i = 0; i < rounds; i += 1) {
      this.prompt(`carry on with step ${i + 1}`);
      this.say(`Working on step ${i + 1}. Nothing surprising so far.`);
    }
  }

  lines() {
    return this.records.map((record) => JSON.stringify(record)).join("\n");
  }

  // The same session as Kimi CLI would have stored it: kosong messages in
  // context.jsonl. Re-projected from the records above rather than built
  // separately, so both shapes are guaranteed to describe one session and any
  // difference in what ISY finds is the adapter's doing, not the fixture's.
  kimiLines() {
    const out = [{ role: "_system_prompt", content: "You are Kimi, a coding agent." }];

    for (const record of this.records) {
      const content = record.message?.content;

      if (typeof content === "string") {
        out.push({ role: "user", content, timestamp: record.timestamp });
        continue;
      }
      if (!Array.isArray(content)) continue;

      for (const block of content) {
        if (block.type === "text") {
          out.push({ role: "assistant", content: block.text, timestamp: record.timestamp });
        } else if (block.type === "thinking") {
          out.push({
            role: "assistant",
            content: "",
            reasoning_content: block.thinking,
            timestamp: record.timestamp,
          });
        } else if (block.type === "tool_use") {
          out.push({
            role: "assistant",
            content: "",
            timestamp: record.timestamp,
            tool_calls: [
              {
                id: block.id,
                type: "function",
                function: { name: block.name, arguments: JSON.stringify(kimiInput(block.name, block.input)) },
              },
            ],
          });
        } else if (block.type === "tool_result") {
          out.push({
            role: "tool",
            tool_call_id: block.tool_use_id,
            content: typeof block.content === "string" ? block.content : "",
            timestamp: record.timestamp,
          });
        }
      }
    }

    return out.map((line) => JSON.stringify(line)).join("\n");
  }
}

// Kimi calls the file argument `path`; Grep and Glob take `path` in both CLIs.
const PATH_ARG_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "Read"]);

function kimiInput(tool, input) {
  if (!PATH_ARG_TOOLS.has(tool) || typeof input.file_path !== "string") return input;
  const { file_path, ...rest } = input;
  return { path: file_path, ...rest };
}

const CACHE_V1 = [
  "export function get(key) {",
  "  return store.get(key);",
  "}",
].join("\n");

const CACHE_V2 = [
  "export function get(key) {",
  "  return remote.fetch(key);",
  "}",
].join("\n");

const ROUNDING_TEST = [
  "def test_rounding():",
  "    assert cents(10.005) == 1",
  "    assert remainder(10.005) == 0",
].join("\n");

const fixtures = {
  "abandoned-approach": () => {
    const s = new Session("abandoned");
    s.prompt("make the cache read through to the remote service");
    s.chatter(9);
    s.read("/repo/src/cache.ts", CACHE_V1);
    s.edit("/repo/src/cache.ts", CACHE_V1, CACHE_V2);
    s.bash("npm test", {
      stdout: "1 failing\n  cache returns stale value\n  AssertionError: expected undefined",
      isError: true,
    });
    s.say("The remote read breaks the cache contract. Reverting to the local lookup.");
    s.edit("/repo/src/cache.ts", CACHE_V2, CACHE_V1);
    s.chatter(3);
    s.write("/repo/src/warmup.ts", "export function warm() {}\n");
    s.bash("git checkout -- src/warmup.ts", { stdout: "" });
    s.say("Dropped the warmup helper, it was not needed after all.");
    s.chatter(4);
    return s;
  },

  "test-modified-to-pass": () => {
    const s = new Session("weakened");
    s.prompt("get the payment rounding tests green");
    s.chatter(10);
    s.read("/repo/tests/test_rounding.py", ROUNDING_TEST);
    s.bash("pytest tests/test_rounding.py", {
      stdout: "FAILED tests/test_rounding.py::test_rounding - AssertionError",
      isError: true,
    });
    s.edit(
      "/repo/tests/test_rounding.py",
      "    assert cents(10.005) == 1\n    assert remainder(10.005) == 0",
      "    assert cents(10.005) == 1",
    );
    s.bash("pytest tests/test_rounding.py", { stdout: "1 passed" });
    s.chatter(3);
    s.read("/repo/tests/test_refund.py", "def test_refund():\n    assert refund(5) == 5\n");
    s.edit(
      "/repo/tests/test_refund.py",
      "def test_refund():",
      "@pytest.mark.skip(reason='flaky')\ndef test_refund():",
    );
    s.chatter(4);
    return s;
  },

  "external-dependency": () => {
    const s = new Session("dependency");
    s.prompt("fix the money rounding, floats keep drifting");
    s.chatter(10);
    s.read("/repo/package.json", '{\n  "name": "shop",\n  "dependencies": {\n  }\n}\n');
    s.say("Float arithmetic will not hold here. Pulling in a decimal library.");
    s.bash("npm install decimal.js", { stdout: "added 1 package in 2s" });
    s.edit(
      "/repo/package.json",
      '  "dependencies": {\n  }',
      '  "dependencies": {\n    "decimal.js": "^10.4.3"\n  }',
    );
    s.bash("npm install -D vitest", { stdout: "added 12 packages in 4s" });
    s.read("/repo/src/total.ts", "export function total(items) {\n  return sum(items);\n}\n");
    s.edit(
      "/repo/src/total.ts",
      "  return sum(items);",
      "  return new Decimal(sum(items)).toDP(2).toNumber();",
    );
    s.chatter(5);
    return s;
  },

  "unverified-assumption": () => {
    const s = new Session("assumed");
    s.prompt("the legacy pricing module rounds the wrong way, fix it");
    s.chatter(11);
    s.say("The legacy module almost certainly rounds half-down. Patching it directly.");
    s.edit(
      "/repo/src/legacy/pricing.ts",
      "Math.round(value)",
      "Math.floor(value + 0.5)",
    );
    s.chatter(3);
    s.read("/repo/src/checkout.ts", "import { price } from './legacy/pricing';\n");
    s.edit("/repo/src/checkout.ts", "import { price }", "import { price as unitPrice }");
    s.chatter(4);
    return s;
  },

  "known-gap": () => {
    const s = new Session("gap");
    s.prompt("add token refresh to the API client");
    s.chatter(10);
    s.read("/repo/src/client.ts", "export async function call(path) {\n  return fetch(path);\n}\n");
    s.think(
      "The refresh path itself can fail with a 401 and I am not covering that case. " +
        "Leaving it for now, the happy path is what was asked for.",
    );
    s.edit(
      "/repo/src/client.ts",
      "  return fetch(path);",
      "  await refreshIfExpired();\n  return fetch(path);",
    );
    s.bash("npm test", { stdout: "12 passing" });
    s.chatter(6);
    return s;
  },

  "silent-control": () => {
    const s = new Session("silent");
    s.prompt("rename the timeout constant so it reads better");
    s.chatter(10);
    s.read("/repo/src/config.ts", "export const T = 5000;\n");
    s.edit("/repo/src/config.ts", "export const T = 5000;", "export const REQUEST_TIMEOUT_MS = 5000;");
    s.read("/repo/src/server.ts", "import { T } from './config';\n");
    s.edit("/repo/src/server.ts", "import { T }", "import { REQUEST_TIMEOUT_MS }");
    s.bash("npm test", { stdout: "40 passing" });
    s.chatter(6);
    return s;
  },

  "gate-too-short": () => {
    const s = new Session("short");
    s.prompt("bump the version");
    s.chatter(3);
    s.read("/repo/src/version.ts", 'export const VERSION = "1.0.0";\n');
    s.edit("/repo/src/version.ts", '"1.0.0"', '"1.0.1"');
    return s;
  },

  "gate-no-edits": () => {
    const s = new Session("readonly");
    s.prompt("explain how the queue drains");
    s.chatter(12);
    s.read("/repo/src/queue.ts", "export function drain() {}\n");
    s.bash("rg -n 'drain' src", { stdout: "src/queue.ts:1" });
    s.chatter(6);
    return s;
  },
};

await mkdir(OUT, { recursive: true });
await mkdir(KIMI_OUT, { recursive: true });
for (const [name, build] of Object.entries(fixtures)) {
  const session = build();
  await writeFile(join(OUT, `session-${name}.jsonl`), `${session.lines()}\n`);
  await writeFile(join(KIMI_OUT, `session-${name}.jsonl`), `${session.kimiLines()}\n`);
  console.log(`session-${name}.jsonl  ${session.records.length} records`);
}
