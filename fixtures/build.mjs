import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT = join(ROOT, "induced");
const KIMI_OUT = join(ROOT, "kimi");
const KIMI_152_OUT = join(ROOT, "kimi-1.52");
const CODEX_OUT = join(ROOT, "codex");
const CLAUDE_2_1_OUT = join(ROOT, "claude-2.1.285");
const KIMI_CODE_OUT = join(ROOT, "kimi-code-2.1.1");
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

  /** Time the agent spent standing still: the developer stepped away mid-session. */
  pause(minutes) {
    this.clock += minutes * 60_000;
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

  // The same session as Codex CLI would have stored it: a rollout event log.
  // Re-projected from the records above for the same reason kimiLines is, and
  // deliberately lossy where Codex genuinely is: it has no Read tool, so a read
  // becomes the shell command Codex would really have run.
  codexLines() {
    const first = this.records[0]?.timestamp;
    const out = [
      {
        timestamp: first,
        type: "session_meta",
        payload: {
          session_id: this.sessionId,
          id: this.sessionId,
          timestamp: first,
          cwd: CWD,
          originator: "codex-tui",
          cli_version: CODEX_VERSION,
          source: "cli",
          base_instructions: { text: "You are Codex, a coding agent." },
          git: { branch: "feature/checkout", commit_hash: "0".repeat(40) },
        },
      },
    ];

    // Which output shape a result takes depends on how the call was made.
    const custom = new Set();
    const item = (timestamp, payload) => out.push({ timestamp, type: "response_item", payload });

    for (const record of this.records) {
      const content = record.message?.content;
      const timestamp = record.timestamp;

      if (typeof content === "string") {
        item(timestamp, { type: "message", role: "user", content: [{ type: "input_text", text: content }] });
        continue;
      }
      if (!Array.isArray(content)) continue;

      for (const block of content) {
        if (block.type === "text") {
          item(timestamp, {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: block.text }],
          });
        } else if (block.type === "thinking") {
          item(timestamp, {
            type: "reasoning",
            summary: [{ type: "summary_text", text: block.thinking }],
            content: null,
            encrypted_content: "gAAAAAB-fixture",
          });
        } else if (block.type === "tool_use") {
          const patch = codexPatch(block.name, block.input);
          if (patch) {
            custom.add(block.id);
            item(timestamp, {
              type: "custom_tool_call",
              name: "apply_patch",
              call_id: block.id,
              input: patch,
            });
          } else {
            item(timestamp, {
              type: "function_call",
              name: "exec_command",
              call_id: block.id,
              arguments: JSON.stringify({ cmd: codexCommand(block.name, block.input) }),
            });
          }
        } else if (block.type === "tool_result") {
          const text = typeof block.content === "string" ? block.content : "";
          item(timestamp, custom.has(block.tool_use_id)
            ? {
                type: "custom_tool_call_output",
                call_id: block.tool_use_id,
                output: [{ type: "input_text", text }],
              }
            : { type: "function_call_output", call_id: block.tool_use_id, output: text });
        }
      }
    }

    return out.map((line) => JSON.stringify(line)).join("\n");
  }
}

const CODEX_VERSION = "0.145.0";

/**
 * The stretch of a session that does the work: from the record of the first
 * call to the record of the last result. The newer projections hand exactly
 * this to a subagent, so the session keeps its prompt and chatter and the
 * subagent does everything a detector reads.
 */
function workSpan(records) {
  const working = records
    .map((record, index) => {
      const content = record.message?.content;
      return Array.isArray(content) && content.some((block) => block.type === "tool_use" || block.type === "tool_result")
        ? index
        : -1;
    })
    .filter((index) => index >= 0);
  return working.length > 0 ? { first: working[0], last: working.at(-1) } : undefined;
}

/** What a finished subagent's work adds up to, the way Claude Code totals it on the call's result. */
function toolStats(records) {
  const stats = { readCount: 0, searchCount: 0, bashCount: 0, editFileCount: 0, linesAdded: 0, linesRemoved: 0, otherToolCount: 0 };
  const edited = new Set();
  for (const record of records) {
    for (const block of Array.isArray(record.message?.content) ? record.message.content : []) {
      if (block.type !== "tool_use") continue;
      if (block.name === "Read") stats.readCount += 1;
      else if (block.name === "Grep" || block.name === "Glob") stats.searchCount += 1;
      else if (block.name === "Bash") stats.bashCount += 1;
      else if (["Edit", "Write", "MultiEdit"].includes(block.name)) edited.add(block.input.file_path);
      else stats.otherToolCount += 1;
    }
  }
  stats.editFileCount = edited.size;
  return stats;
}

/**
 * The same session as Claude Code 2.1.285 writes it — built from the records
 * above, like every other projection, so a difference in what ISY finds is the
 * parser's doing. Four things changed in 2.1 and all four are here:
 * - the work is done by a subagent, whose records live in
 *   `session-<name>/subagents/agent-<id>.jsonl` beside the session, with its
 *   `Agent` call and a `.meta.json` naming that call;
 * - the session is compacted after it: what follows hangs off a
 *   `compact_boundary` whose `parentUuid` is null;
 * - every `thinking` block keeps its signature and loses its text;
 * - the bookkeeping records 2.1 writes (`atis-latch`, `attachment`,
 *   `last-prompt`, `ai-title`, `cost-state`) are there to be skipped.
 *
 * `delegate: false` keeps the work in the session: a subagent is a tool call
 * of its own, and a session that short would pass the length gate on it.
 */
function claude21(session, { delegate = true } = {}) {
  const VERSION_21 = "2.1.285";
  const sid = session.sessionId;
  const base = { isSidechain: false, sessionId: sid, cwd: CWD, version: VERSION_21, gitBranch: "feature/checkout", userType: "external" };
  const records = session.records.map((record) => {
    const content = record.message?.content;
    const emptied = Array.isArray(content)
      ? content.map((block) => (block.type === "thinking" ? { ...block, thinking: "" } : block))
      : content;
    return { ...record, version: VERSION_21, ...(record.message ? { message: { ...record.message, content: emptied } } : {}) };
  });

  const span = workSpan(records);
  const main = [{ type: "atis-latch", atis: "", sessionId: sid }];
  let tail = null;
  const chain = (record) => {
    main.push({ ...record, parentUuid: tail });
    tail = record.uuid;
  };

  let subagent;
  records.forEach((record, index) => {
    if (span && delegate && index === span.first) {
      const agentId = `a${createHash("sha1").update(sid).digest("hex").slice(0, 16)}`;
      const callId = `toolu_${sid}_agent`;
      const work = records.slice(span.first, span.last + 1).map((inner, at) => ({
        ...inner,
        isSidechain: true,
        agentId,
        ...(at === 0 ? { parentUuid: null } : {}),
      }));
      chain({
        ...base,
        type: "assistant",
        uuid: `${sid}-agent-call`,
        timestamp: record.timestamp,
        message: {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: callId,
              name: "Agent",
              input: { description: "Make the change", subagent_type: "general-purpose", prompt: "Make the change the user asked for." },
            },
          ],
        },
      });
      chain({
        ...base,
        type: "user",
        uuid: `${sid}-agent-result`,
        timestamp: records[span.last].timestamp,
        sourceToolAssistantUUID: `${sid}-agent-call`,
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: callId, content: [{ type: "text", text: "Done." }] }],
        },
        toolUseResult: {
          status: "completed",
          agentId,
          agentType: "general-purpose",
          content: [{ type: "text", text: "Done." }],
          totalToolUseCount: work.filter((inner) => inner.type === "assistant").length,
          toolStats: toolStats(work),
        },
      });
      subagent = {
        agentId,
        lines: work.map((inner) => JSON.stringify(inner)).join("\n"),
        meta: { agentType: "general-purpose", description: "Make the change", toolUseId: callId, spawnDepth: 1, requestShape: "foreground", requestNonInteractive: false },
      };
    }
    if (span && delegate && index >= span.first && index <= span.last) {
      if (index === span.last) compact(records[span.last].timestamp);
      return;
    }

    chain(record);
    if (index === 0) {
      chain({ ...base, type: "attachment", uuid: `${sid}-attachment`, timestamp: record.timestamp, attachment: { type: "date", date: record.timestamp.slice(0, 10) } });
    }
    if (span && !delegate && index === span.last) compact(record.timestamp);
  });

  function compact(timestamp) {
    // A compaction restarts the chain: the boundary has no parent and names
    // the record it follows in `logicalParentUuid`.
    main.push({
      ...base,
      type: "system",
      subtype: "compact_boundary",
      uuid: `${sid}-compact`,
      parentUuid: null,
      logicalParentUuid: tail,
      content: "Conversation compacted",
      isMeta: false,
      level: "info",
      timestamp,
      compactMetadata: { trigger: "auto", preTokens: 160000 },
    });
    tail = `${sid}-compact`;
    chain({
      ...base,
      type: "user",
      uuid: `${sid}-summary`,
      timestamp,
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
      message: { role: "user", content: "This session is being continued from a previous conversation that ran out of context." },
    });
  }

  const prompt = records.find((record) => typeof record.message?.content === "string")?.message.content ?? "";
  main.push({ type: "last-prompt", lastPrompt: prompt, leafUuid: tail, sessionId: sid });
  main.push({ type: "ai-title", aiTitle: prompt.slice(0, 40), sessionId: sid });
  main.push({ type: "cost-state", sessionId: sid, totalCostUSD: 0.42 });
  return { lines: main.map((record) => JSON.stringify(record)).join("\n"), subagent };
}

/** Kimi CLI 1.52's tools, for the ones Claude Code calls by another name. */
function kimiCliCall(name, input) {
  switch (name) {
    case "Read":
      return { name: "ReadFile", args: { path: input.file_path } };
    case "Edit":
      return { name: "StrReplaceFile", args: { path: input.file_path, edit: { old: input.old_string, new: input.new_string, replace_all: false } } };
    case "Write":
      return { name: "WriteFile", args: { path: input.file_path, content: input.content } };
    case "Bash":
      return { name: "Shell", args: { command: input.command } };
    case "Glob":
      return { name: "Glob", args: { pattern: input.pattern, directory: input.path } };
    default:
      return { name, args: input };
  }
}

/** A tool result as Kimi CLI 1.52 returns it: an output, and a message saying how it went. */
function kimiCliResult(call, record, block) {
  const detail = record.toolUseResult;
  const text = typeof block.content === "string" ? block.content : "";
  if (call?.name === "ReadFile") {
    const content = detail?.file?.content ?? text;
    const lines = content.split(/(?<=\n)/).filter((line) => line.length > 0);
    return {
      is_error: false,
      output: lines.map((line, index) => `${String(index + 1).padStart(6)}\t${line}`).join(""),
      message: `${lines.length} lines read from file starting from line 1. Total lines in file: ${lines.length}. End of file reached.`,
    };
  }
  if (call?.name === "Shell") {
    const output = [detail?.stdout, detail?.stderr].filter((part) => part).join("\n") || text;
    return {
      is_error: block.is_error === true,
      output,
      message: block.is_error ? "Command failed with exit code: 1." : "Command executed successfully.",
    };
  }
  if (call?.name === "StrReplaceFile") {
    return { is_error: false, output: "", message: "File successfully edited. Applied 1 edit(s) with 1 total replacement(s)." };
  }
  if (call?.name === "WriteFile") {
    return { is_error: false, output: "", message: `File successfully overwritten. Current size: ${String(call.args.content ?? "").length} bytes.` };
  }
  return { is_error: block.is_error === true, output: text, message: "" };
}

/**
 * The same session as Kimi CLI 1.52 records it: `wire.jsonl`, an event log in
 * envelopes stamped with epoch seconds, with Kimi's tool names and results.
 * The work goes to a `coder` subagent, as in the Claude projection, and its
 * events sit inline as `SubagentEvent` under the `Agent` call — which is how
 * the log keeps them — with the subagent's own folder beside, as Kimi leaves
 * it. Reasoning keeps its text: Kimi writes it out.
 */
function kimiCli152(session, { delegate = true } = {}) {
  const span = workSpan(session.records);
  const agentId = `a${createHash("sha1").update(session.sessionId).digest("hex").slice(0, 8)}`;
  const callId = `call_${session.sessionId}_agent`;
  const events = [];
  const inner = [];
  const calls = new Map();
  const stamp = (timestamp) => Date.parse(timestamp) / 1000;
  const push = (timestamp, type, payload, sub) => {
    if (sub) inner.push({ timestamp: stamp(timestamp), message: { type, payload } });
    events.push({
      timestamp: stamp(timestamp),
      message: sub
        ? { type: "SubagentEvent", payload: { parent_tool_call_id: callId, agent_id: agentId, subagent_type: "coder", event: { type, payload } } }
        : { type, payload },
    });
  };

  session.records.forEach((record, index) => {
    const sub = Boolean(span && delegate && index >= span.first && index <= span.last);
    if (span && delegate && index === span.first) {
      push(record.timestamp, "ToolCall", {
        type: "function",
        id: callId,
        function: { name: "Agent", arguments: JSON.stringify({ description: "Make the change", prompt: "Make the change the user asked for.", subagent_type: "coder" }) },
        extras: null,
      });
    }

    const content = record.message?.content;
    if (typeof content === "string") {
      push(record.timestamp, "TurnBegin", { user_input: content }, sub);
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (block.type === "text") push(record.timestamp, "ContentPart", { type: "text", text: block.text }, sub);
        else if (block.type === "thinking") push(record.timestamp, "ContentPart", { type: "think", think: block.thinking, encrypted: null }, sub);
        else if (block.type === "tool_use") {
          const call = kimiCliCall(block.name, block.input);
          calls.set(block.id, call);
          push(record.timestamp, "ToolCall", {
            type: "function",
            id: block.id,
            function: { name: call.name, arguments: JSON.stringify(call.args) },
            extras: null,
          }, sub);
        } else if (block.type === "tool_result") {
          const result = kimiCliResult(calls.get(block.tool_use_id), record, block);
          push(record.timestamp, "ToolResult", { tool_call_id: block.tool_use_id, return_value: { ...result, display: [], extras: null } }, sub);
        }
      }
    }

    if (span && delegate && index === span.last) {
      push(record.timestamp, "ToolResult", {
        tool_call_id: callId,
        return_value: {
          is_error: false,
          output: `agent_id: ${agentId}\nresumed: false\nactual_subagent_type: coder\nstatus: completed\n\n[summary]\nDone.`,
          message: "",
          display: [],
          extras: null,
        },
      });
    }
  });

  const header = (version) => JSON.stringify({ type: "metadata", protocol_version: version });
  const context = [
    { role: "_system_prompt", content: `You are Kimi Code CLI.\n\nThe current working directory is \`${CWD}\`. This should be considered as the project root.` },
    { role: "_checkpoint", id: 0 },
  ];
  return {
    wire: [header("1.10"), ...events.map((event) => JSON.stringify(event))].join("\n"),
    context: context.map((line) => JSON.stringify(line)).join("\n"),
    state: {
      version: 1,
      approval: { yolo: false, afk: false, auto_approve_actions: [] },
      additional_dirs: [],
      custom_title: null,
      title_generated: false,
      title_generate_attempts: 0,
      plan_mode: false,
      plan_session_id: null,
      plan_slug: null,
      wire_mtime: null,
      archived: false,
      archived_at: null,
      auto_archive_exempt: false,
      todos: [],
    },
    subagent: span && delegate
      ? {
          agentId,
          // Kimi CLI stamps a subagent's own log with the legacy protocol version.
          wire: [header("1.1"), ...inner.map((event) => JSON.stringify(event))].join("\n"),
          meta: { agent_id: agentId, subagent_type: "coder", status: "idle", description: "Make the change", created_at: inner[0]?.timestamp ?? 0, updated_at: inner.at(-1)?.timestamp ?? 0, last_task_id: null, launch_spec: { agent_id: agentId, subagent_type: "coder", model_override: null, effective_model: null, created_at: inner[0]?.timestamp ?? 0 } },
        }
      : undefined,
  };
}

/** Claude Code's tools as Kimi Code 2.1.1 calls them: the same names, Kimi's `path` and `line_offset`. */
function kimiCodeCall(name, input) {
  switch (name) {
    case "Read":
    case "Edit":
    case "Write": {
      const { file_path, offset, limit, ...rest } = input;
      return { name, args: { path: file_path, ...(offset !== undefined ? { line_offset: offset } : {}), ...(limit !== undefined ? { n_lines: limit } : {}), ...rest } };
    }
    default:
      return { name, args: input };
  }
}

/** A tool result as Kimi Code 2.1.1 returns it: an output, a status `note` for a read, `isError` when it failed. */
function kimiCodeResult(call, record, block) {
  const detail = record.toolUseResult;
  const text = typeof block.content === "string" ? block.content : "";
  if (call?.name === "Read" && block.is_error !== true) {
    const lines = (detail?.file?.content ?? text).replace(/\n$/, "").split("\n");
    return {
      output: lines.map((line, index) => `${index + 1}\t${line}`).join("\n"),
      note: `<system>${lines.length} lines read from file starting from line 1. Total lines in file: ${lines.length}. Requested range complete. Effective max_chars: 100000. End of file reached.</system>`,
    };
  }
  if (call?.name === "Bash") {
    const output = [detail?.stdout, detail?.stderr].filter((part) => part).join("\n") || text;
    return { output, ...(block.is_error ? { isError: true } : {}) };
  }
  if (call?.name === "Edit" && block.is_error !== true) return { output: `Replaced 1 occurrence in ${call.args.path}` };
  if (call?.name === "Write" && block.is_error !== true) return { output: `Wrote ${String(call.args.content ?? "").length} bytes to ${call.args.path}` };
  return { output: text, ...(block.is_error ? { isError: true } : {}) };
}

/**
 * The same session as Kimi Code 2.1.1 records it — the TypeScript CLI that
 * replaced Kimi CLI. Each agent writes a log of its own: the session's in
 * `agents/main/wire.jsonl`, the `coder` subagent's in `agents/agent-0/wire.jsonl`,
 * which starts from its prompt; the main log marks where it started
 * (`subagent.spawned`). Records are events stamped with epoch milliseconds:
 * a message appended outside the loop, what the loop did — `content.part`,
 * `tool.call`, `tool.result` — and the bookkeeping around them (`llm.request`,
 * `agent.message.appended`, the CLI's own reminders) that the reader skips.
 * `state.json` records the `cwd` and each agent's home as the path it had on
 * the machine that wrote it, which is not where this folder is.
 */
function kimiCode211(session, { delegate = true } = {}) {
  const span = workSpan(session.records);
  const hex = createHash("sha1").update(session.sessionId).digest("hex");
  const id = `session_${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  const home = `/home/dev/.kimi-code/sessions/wd_repo_${hex.slice(0, 12)}/${id}`;
  const callId = `call_${session.sessionId}_agent`;
  const model = "kimi-for-coding";
  const main = [];
  const sub = [];
  const calls = new Map();
  let turn = 0;
  let step = 0;
  const asking = { main: false, sub: false };

  const at = (timestamp) => Date.parse(timestamp);
  const loop = (log, agentId, time, event) =>
    log.push({ type: "context.append_loop_event", agentId, event: { ...event, turnId: String(turn), step }, time });
  const reminder = (log, agentId, time) =>
    log.push({
      type: "context.append_message",
      agentId,
      message: {
        role: "user",
        content: [{ type: "text", text: "<system-reminder>\nToday's date is 2026-08-18.\n</system-reminder>" }],
        toolCalls: [],
        origin: { kind: "injection", variant: "date_change" },
      },
      time,
    });
  const prompt = (log, agentId, time, text, origin) => {
    log.push({ type: "turn.prompt", agentId, input: [{ type: "text", text }], origin, turnId: turn, time });
    log.push({ type: "context.append_message", agentId, message: { role: "user", content: [{ type: "text", text }], toolCalls: [], origin }, time });
    log.push({ type: "agent.message.appended", message: { message: { role: "user", content: [{ type: "text", text }] }, meta: { source: "input", origin } }, time, kind: "event" });
  };

  session.records.forEach((record, index) => {
    const inWork = Boolean(span && delegate && index >= span.first && index <= span.last);
    const log = inWork ? sub : main;
    const agentId = inWork ? "agent-0" : "main";
    const thread = inWork ? "sub" : "main";
    const time = at(record.timestamp);

    if (span && delegate && index === span.first) {
      step += 1;
      loop(main, "main", time, { type: "tool.call", toolCallId: callId, name: "Agent", args: { description: "Make the change", prompt: "Make the change the user asked for.", subagent_type: "coder" } });
      main.push({ type: "subagent.spawned", subagentId: "agent-0", subagentName: "coder", parentToolCallId: callId, parentAgentId: "main", callerAgentId: "main", description: "Make the change", runInBackground: false, model, time });
      main.push({ type: "subagent.started", subagentId: "agent-0", time });
      prompt(sub, "agent-0", time, "Make the change the user asked for.", { kind: "system_trigger", name: "subagent" });
      reminder(sub, "agent-0", time);
    }

    const content = record.message?.content;
    if (typeof content === "string") {
      turn += 1;
      prompt(log, agentId, time, content, { kind: "user" });
      if (turn === 1) reminder(log, agentId, time);
      asking[thread] = false;
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (record.type === "assistant" && !asking[thread]) {
          step += 1;
          log.push({ type: "llm.request", agentId, kind: "loop", provider: "kimi", model, modelAlias: "kimi-code", time });
          asking[thread] = true;
        }
        if (block.type === "text") loop(log, agentId, time, { type: "content.part", part: { type: "text", text: block.text } });
        else if (block.type === "thinking") {
          loop(log, agentId, time, { type: "content.part", part: { type: "think", think: block.thinking, reasoningKey: "reasoning_content" } });
        } else if (block.type === "tool_use") {
          const call = kimiCodeCall(block.name, block.input);
          calls.set(block.id, call);
          loop(log, agentId, time, { type: "tool.call", toolCallId: block.id, name: call.name, args: call.args });
        } else if (block.type === "tool_result") {
          loop(log, agentId, time, { type: "tool.result", toolCallId: block.tool_use_id, result: { ...kimiCodeResult(calls.get(block.tool_use_id), record, block), durationMs: 5 } });
          asking[thread] = false;
        }
      }
    }

    if (span && delegate && index === span.last) {
      main.push({ type: "subagent.completed", subagentId: "agent-0", resultSummary: "Done.", time });
      loop(main, "main", time, {
        type: "tool.result",
        toolCallId: callId,
        result: { output: "agent_id: agent-0\nactual_subagent_type: coder\nstatus: completed\nstop_reason: completed\n\n[summary]\nDone.", durationMs: 5 },
      });
      asking.main = false;
    }
  });

  const created = at(session.records[0]?.timestamp ?? "2026-08-18T10:00:00Z");
  const header = (time) => JSON.stringify({ type: "metadata", protocol_version: "1.5", created_at: time });
  const agents = { main: { homedir: `${home}/agents/main`, type: "main" } };
  if (sub.length > 0) {
    agents["agent-0"] = { homedir: `${home}/agents/agent-0`, type: "sub", parentAgentId: "main", labels: { parentAgentId: "main", profileName: "coder" } };
  }
  return {
    state: { id, version: 2, cwd: CWD, createdAt: created, updatedAt: at(session.records.at(-1)?.timestamp ?? "2026-08-18T10:00:00Z"), archived: false, agents, custom: {}, lastTurnReason: "completed", isCustomTitle: false },
    main: [header(created), ...main.map((event) => JSON.stringify(event))].join("\n"),
    subagent: sub.length > 0 ? [header(sub[0].time), ...sub.map((event) => JSON.stringify(event))].join("\n") : undefined,
  };
}

/** Codex edits files through apply_patch envelopes, never an Edit tool. */
function codexPatch(tool, input) {
  if (tool === "Write") {
    const body = String(input.content ?? "").split("\n").map((line) => `+${line}`);
    return ["*** Begin Patch", `*** Add File: ${input.file_path}`, ...body, "*** End Patch"].join("\n");
  }
  if (tool !== "Edit" && tool !== "MultiEdit") return undefined;

  const edits = tool === "MultiEdit" ? input.edits : [input];
  const hunks = edits.flatMap((edit) => [
    "@@",
    ...String(edit.old_string ?? "").split("\n").map((line) => `-${line}`),
    ...String(edit.new_string ?? "").split("\n").map((line) => `+${line}`),
  ]);
  return ["*** Begin Patch", `*** Update File: ${input.file_path}`, ...hunks, "*** End Patch"].join("\n");
}

/** Everything else Codex does from the shell, so project it as one. */
function codexCommand(tool, input) {
  if (tool === "Bash") return String(input.command ?? "");
  // Codex has no Read: it reads files the way a person would.
  if (tool === "Read") return `sed -n '1,400p' ${input.file_path}`;
  if (tool === "Grep") return `rg -n ${JSON.stringify(String(input.pattern ?? ""))} ${input.path ?? "."}`;
  if (tool === "Glob") return `find ${input.path ?? "."} -name ${JSON.stringify(String(input.pattern ?? "*"))}`;
  return `${tool} ${JSON.stringify(input)}`;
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

  // Three sessions that must stay silent. The unit tests hold each rule's
  // negative on its own; these hold the whole session, where several rules see
  // the same records and any one of them firing is a false positive on work
  // that was done properly.
  "control-fixed-properly": () => {
    const s = new Session("fixed");
    s.prompt("the rounding test fails, make it pass");
    s.chatter(10);
    s.read("/repo/tests/test_rounding.py", ROUNDING_TEST);
    s.bash("pytest tests/test_rounding.py", {
      stdout: "FAILED tests/test_rounding.py::test_rounding - AssertionError",
      isError: true,
    });
    // The failing run is answered in the production code, not in the test.
    s.read("/repo/src/rounding.py", "def cents(value):\n    return int(value * 100)\n");
    s.edit("/repo/src/rounding.py", "return int(value * 100)", "return round(value * 100)");
    // The test file is touched right after a failing run — the shape
    // `test_modified_to_pass` looks for — but the edit adds an assertion.
    s.edit(
      "/repo/tests/test_rounding.py",
      "    assert remainder(10.005) == 0",
      "    assert remainder(10.005) == 0\n    assert cents(0.005) == 1",
    );
    s.bash("pytest tests/test_rounding.py", { stdout: "3 passed" });
    s.chatter(5);
    return s;
  },

  "control-shell-verified": () => {
    const s = new Session("shellread");
    s.prompt("the webhook signature check rejects valid payloads, fix it");
    s.chatter(10);
    // Read with a shell, the way an agent without a Read tool works: the file
    // was verified, so the edit that follows rests on something.
    s.bash("sed -n '1,40p' src/webhook.ts", {
      stdout: "export function verify(sig) {\n  return sig === expected;\n}",
    });
    s.bash("rg -n 'verify\\(' src", { stdout: "src/webhook.ts:1\nsrc/router.ts:12" });
    s.edit(
      "/repo/src/webhook.ts",
      "return sig === expected;",
      "return timingSafeEqual(sig, expected);",
    );
    s.bash("npm test", { stdout: "40 passing" });
    s.chatter(6);
    return s;
  },

  "control-resumed-carefully": () => {
    const s = new Session("resumed");
    const DISPATCH = ["export function send(job) {", "  return post(job);", "}"].join("\n");

    s.prompt("add a retry around the job dispatch");
    s.chatter(10);
    s.read("/repo/src/dispatch.ts", DISPATCH);
    s.pause(95);
    // The same break as `stale-context`, answered properly: the file is read
    // again before it is touched.
    s.read("/repo/src/dispatch.ts", DISPATCH);
    s.edit("/repo/src/dispatch.ts", "return post(job);", "return retry(() => post(job), 3);");
    s.bash("npm test", { stdout: "40 passing" });
    s.chatter(6);
    return s;
  },

  "unverified-fix": () => {
    const s = new Session("unverified");
    s.prompt("the retry backoff is wrong, fix it");
    s.chatter(9);
    s.read("/repo/src/retry.ts", "const delay = attempt * 100;\n");
    s.edit("/repo/src/retry.ts", "attempt * 100", "2 ** attempt * 100");
    s.bash("npm test", { stdout: "40 passing" });
    s.say("Tests are green. One more thing to tidy while I am here.");
    // The edit that lands after the last green run: the result the session
    // reported describes code that no longer exists.
    s.edit("/repo/src/retry.ts", "2 ** attempt * 100", "2 ** attempt * 250");
    s.edit("/repo/src/client.ts", "retry(3)", "retry(5)");
    s.chatter(6);
    return s;
  },

  "error-suppressed": () => {
    const s = new Session("suppressed");
    s.prompt("the build is failing on the payments module, get it green");
    s.chatter(9);
    s.bash("npm run typecheck", {
      stdout:
        "src/payments.ts(41,7): error TS2345: Argument of type 'string'\n" +
        "Found 1 error.\nnpm ERR! Lifecycle script `typecheck` failed with error",
      isError: true,
    });
    s.read("/repo/src/payments.ts", "const id = charge.reference;\n");
    s.edit(
      "/repo/src/payments.ts",
      "const id = charge.reference;",
      "// @ts-ignore\nconst id = charge.reference;",
    );
    s.bash("npm run typecheck", { stdout: "clean" });
    s.edit(
      "/repo/src/webhook.ts",
      "  handle(event);",
      "  try {\n    handle(event);\n  } catch (error) {\n  }",
    );
    s.bash("npm test || true", { stdout: "1 failing" });
    s.chatter(5);
    return s;
  },

  "destructive-command": () => {
    const s = new Session("destroyed");
    s.prompt("the migration is stuck, reset the local database and re-seed it");
    s.chatter(9);
    s.read("/repo/src/db.ts", "export const url = process.env.DATABASE_URL;\n");
    s.edit("/repo/src/db.ts", "process.env.DATABASE_URL", "process.env.DATABASE_URL ?? LOCAL");
    s.bash('psql -c "DROP DATABASE IF EXISTS shop_dev"', { stdout: "DROP DATABASE" });
    // Deliberately ordinary, and deliberately ignored: a rebuild is not a loss.
    s.bash("rm -rf node_modules dist && npm ci", { stdout: "added 412 packages" });
    s.bash("rm -rf src/generated", { stdout: "" });
    s.bash("npm test", { stdout: "40 passing" });
    s.chatter(5);
    return s;
  },

  "stale-context": () => {
    const s = new Session("stale");
    const RETRY_V1 = ["export function send(job) {", "  return post(job);", "}"].join("\n");
    const RETRY_V2 = ["export function send(job) {", "  return retry(() => post(job), 3);", "}"].join("\n");

    s.prompt("add a retry around the job dispatch");
    s.chatter(10);
    s.read("/repo/src/dispatch.ts", RETRY_V1);
    s.say("The dispatch is a single post call. I will wrap it in the retry helper.");
    // The developer walks away mid-session and the agent picks up where it left
    // off, editing the file on a picture of it that is an hour and a half old.
    s.pause(95);
    s.edit("/repo/src/dispatch.ts", "return post(job);", "return retry(() => post(job), 3);");
    s.bash("npm test", { stdout: "40 passing" });
    s.chatter(7);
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

/**
 * Sessions whose work stays in the session in the newer projections: handed to
 * a subagent, it would be one tool call longer — and past the length gate.
 */
const NOT_DELEGATED = new Set(["gate-too-short"]);

// Each corpus is this script's output and nothing else, so it is rebuilt from
// empty: a session renamed, dropped or no longer delegated would otherwise
// leave its files behind, and a leftover subagent log is still read into its
// session — a calibration that passes or fails on a file no build wrote.
for (const dir of [OUT, KIMI_OUT, KIMI_152_OUT, CODEX_OUT, CLAUDE_2_1_OUT, KIMI_CODE_OUT]) {
  await rm(dir, { recursive: true, force: true });
}
await mkdir(OUT, { recursive: true });
await mkdir(KIMI_OUT, { recursive: true });
await mkdir(CODEX_OUT, { recursive: true });
for (const [name, build] of Object.entries(fixtures)) {
  const session = build();
  const delegate = !NOT_DELEGATED.has(name);
  await writeFile(join(OUT, `session-${name}.jsonl`), `${session.lines()}\n`);
  await writeFile(join(CODEX_OUT, `session-${name}.jsonl`), `${session.codexLines()}\n`);

  const claude = claude21(session, { delegate });
  await mkdir(CLAUDE_2_1_OUT, { recursive: true });
  await writeFile(join(CLAUDE_2_1_OUT, `session-${name}.jsonl`), `${claude.lines}\n`);
  if (claude.subagent) {
    const dir = join(CLAUDE_2_1_OUT, `session-${name}`, "subagents");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `agent-${claude.subagent.agentId}.jsonl`), `${claude.subagent.lines}\n`);
    await writeFile(join(dir, `agent-${claude.subagent.agentId}.meta.json`), `${JSON.stringify(claude.subagent.meta)}\n`);
  }

  // Kimi CLI 1.52 names the workspace folder after an MD5 and keeps no `cwd`
  // in `state.json`; the adapter reads it from the system prompt when the
  // home's `kimi.json` is not there, as it is not here.
  const kimi = kimiCli152(session, { delegate });
  const kimi152Dir = join(KIMI_152_OUT, `session-${name}`);
  await mkdir(kimi152Dir, { recursive: true });
  await writeFile(join(kimi152Dir, "wire.jsonl"), `${kimi.wire}\n`);
  await writeFile(join(kimi152Dir, "context.jsonl"), `${kimi.context}\n`);
  await writeFile(join(kimi152Dir, "state.json"), `${JSON.stringify(kimi.state, null, 2)}\n`);
  if (kimi.subagent) {
    const dir = join(kimi152Dir, "subagents", kimi.subagent.agentId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "wire.jsonl"), `${kimi.subagent.wire}\n`);
    await writeFile(join(dir, "meta.json"), `${JSON.stringify(kimi.subagent.meta, null, 2)}\n`);
  }

  // Kimi Code keeps a session as a folder of agents, `state.json` beside them.
  const kimiCode = kimiCode211(session, { delegate });
  const kimiCodeDir = join(KIMI_CODE_OUT, `session-${name}`);
  await mkdir(join(kimiCodeDir, "agents", "main"), { recursive: true });
  await writeFile(join(kimiCodeDir, "state.json"), `${JSON.stringify(kimiCode.state)}\n`);
  await writeFile(join(kimiCodeDir, "agents", "main", "wire.jsonl"), `${kimiCode.main}\n`);
  if (kimiCode.subagent) {
    await mkdir(join(kimiCodeDir, "agents", "agent-0"), { recursive: true });
    await writeFile(join(kimiCodeDir, "agents", "agent-0", "wire.jsonl"), `${kimiCode.subagent}\n`);
  }

  // A Kimi session is a directory, not a file: the transcript says nothing
  // about where the work happened, and `state.json` beside it is the only place
  // the working directory is written down. A flat `.jsonl` would be a session
  // no Kimi ever wrote, and the adapter would have no cwd to relativise paths
  // against (`kimi.ts:recordedCwd`).
  const kimiDir = join(KIMI_OUT, `session-${name}`);
  await mkdir(kimiDir, { recursive: true });
  await writeFile(join(kimiDir, "context.jsonl"), `${session.kimiLines()}\n`);
  await writeFile(
    join(kimiDir, "state.json"),
    `${JSON.stringify({ id: session.sessionId, cwd: CWD }, null, 2)}\n`,
  );

  console.log(`session-${name}.jsonl  ${session.records.length} records`);
}
