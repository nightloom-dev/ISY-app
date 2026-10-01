// Runs every induced session through stage 0 once per CLI: as Claude Code
// stored it, as Kimi CLI would have (the older `context.jsonl` and the 1.52
// event log), as Kimi Code 2.1.1 writes it (a log per agent), as Codex CLI
// would have, and as Claude Code 2.1.285 writes it now — a subagent's file
// beside the session, a compaction the rest of the session is read past,
// reasoning with no text. Every file describes the same session, so a
// difference is that format's reader losing or inventing something.
//
// The main path crossing a compaction is not tested here: stage 0 needs it
// only for a rewind before one, and no induced session rewinds. The CLI's own
// `parser.test.ts` covers it ("follows a compaction back to the work before it").
//
// Record indices legitimately differ between the two shapes, so this compares
// what the signal actually is — category, file, wording — not where it sat.
import { execFile } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

async function analyse(dir) {
  // The installed CLI, not a source tree: it lives in its own repository now,
  // so what is calibrated here is the build that was actually published.
  const { stdout } = await run(
    process.execPath,
    [join(ROOT, "node_modules/isy/dist/index.js"), "analyze", join(ROOT, "fixtures", dir), "--json"],
    { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 },
  );

  const report = JSON.parse(stdout);
  const byName = new Map();
  const twice = new Set();
  for (const session of report.sessions) {
    // A session is the corpus entry its file sits in: `session-<name>.jsonl`,
    // or a `session-<name>/` folder — a Kimi session, or the subagents beside
    // a Claude one. Two results under one name are a subagent's file analysed
    // as a session of its own, which a reader must never do: kept apart, the
    // subagent alone reproduces most of its session's findings, and would
    // pass for it.
    const name = relative(join(ROOT, "fixtures", dir), session.file)
      .split(/[\\/]/)[0]
      .replace(/^session-/, "")
      .replace(/\.jsonl$/, "");
    if (byName.has(name)) {
      twice.add(name);
      continue;
    }
    byName.set(name, {
      eligible: session.eligible,
      reason: session.reason ?? null,
      knownGapReachable: session.knownGapReachable,
      signals: session.candidates
        .map((c) => `${c.category} ${c.filePath ?? "-"} :: ${c.detail}`)
        .sort(),
    });
  }
  return { byName, twice };
}

/**
 * Differences we have looked at and accepted, keyed by adapter and session.
 * Anything not listed here fails the run.
 *
 * Kimi — Claude Code's Read tool result carries the whole file as structured
 * data (toolUseResult.file.content), which lets the content tracker say a file
 * was returned to a state it already had. Kimi's tool result is plain text, so
 * the same revert is caught by the edit-pair path instead and worded
 * differently. Same category, same file, still reported — only the sentence
 * differs.
 *
 * Not reconstructed on purpose: if Kimi's Read output carries line numbers or a
 * header, feeding it to the revert tracker as file content would invent
 * reverts. Resolve when a real Kimi Read result has been looked at.
 *
 * Codex — same difference, for a stronger reason: Codex has no Read tool at
 * all. It reads files with `sed`/`cat` like a person, so a read is a shell
 * command whose stdout we will not pass off as file content.
 */
const KNOWN_DETAIL_DIFFERENCES = {
  kimi: {
    "abandoned-approach": ["abandoned_approach src/cache.ts"],
  },
  codex: {
    "abandoned-approach": ["abandoned_approach src/cache.ts"],
  },
};

/**
 * Session-level flags a format must report differently, keyed by adapter and
 * session: the value is required, not merely allowed, since a reader that
 * lost the difference would otherwise pass.
 *
 * Claude Code 2.1.285 — the projection keeps each `thinking` block's signature
 * and drops its text, which is how 2.1 records most reasoning. `known_gap` is
 * read out of that text by stage 2, so with none left it is unreachable: the
 * flag says what the transcript holds, not what the model thought.
 */
const EXPECTED_FLAGS = {
  "claude-2.1.285": {
    "known-gap": { knownGapReachable: false },
  },
};

const signalKey = (signal) => signal.split(" :: ")[0];

const ADAPTERS = [
  { dir: "kimi", label: "Kimi (context.jsonl)" },
  { dir: "kimi-1.52", label: "Kimi CLI 1.52" },
  { dir: "kimi-code-2.1.1", label: "Kimi Code 2.1.1" },
  { dir: "codex", label: "Codex" },
  { dir: "claude-2.1.285", label: "Claude Code 2.1.285" },
];

const { byName: claude, twice: claudeTwice } = await analyse("induced");
let failed = 0;
if (claudeTwice.size > 0) {
  failed += claudeTwice.size;
  console.log(`\nClaude Code: analysed twice — ${[...claudeTwice].join(", ")}`);
}

for (const adapter of ADAPTERS) {
  const { byName: other, twice } = await analyse(adapter.dir);
  const allowedFor = KNOWN_DETAIL_DIFFERENCES[adapter.dir] ?? {};
  console.log(`\n${adapter.label} vs Claude Code`);

  for (const name of [...claude.keys()].sort()) {
    const a = claude.get(name);
    const b = other.get(name);

    const problems = [];
    const notes = [];
    if (twice.has(name)) problems.push("analysed twice: a subagent's file read as a session of its own");
    if (!b) problems.push(`missing from the ${adapter.label} corpus`);
    else {
      if (a.eligible !== b.eligible) problems.push(`eligible ${a.eligible} vs ${b.eligible}`);
      if (a.reason !== b.reason) problems.push(`reason ${a.reason} vs ${b.reason}`);
      const expected = EXPECTED_FLAGS[adapter.dir]?.[name]?.knownGapReachable;
      if (expected !== undefined && b.knownGapReachable !== expected) {
        problems.push(`knownGapReachable ${b.knownGapReachable}, expected ${expected}`);
      } else if (a.knownGapReachable !== b.knownGapReachable) {
        const flag = `knownGapReachable ${a.knownGapReachable} vs ${b.knownGapReachable}`;
        if (expected !== undefined) notes.push(`${flag}, as expected`);
        else problems.push(flag);
      }
      const allowed = allowedFor[name] ?? [];
      const accepted = (signal) => {
        const key = signalKey(signal);
        // Accepted only when the other format still raises the same signal for
        // the same file, and we have written down why the wording differs.
        return (
          allowed.includes(key) &&
          a.signals.some((s) => signalKey(s) === key) &&
          b.signals.some((s) => signalKey(s) === key)
        );
      };

      for (const signal of a.signals) {
        if (b.signals.includes(signal)) continue;
        if (accepted(signal)) notes.push(`claude wording: ${signal}`);
        else problems.push(`lost: ${signal}`);
      }
      for (const signal of b.signals) {
        if (a.signals.includes(signal)) continue;
        if (accepted(signal)) notes.push(`${adapter.dir} wording: ${signal}`);
        else problems.push(`gained: ${signal}`);
      }
    }

    if (problems.length === 0) {
      console.log(`  ok       ${name}  (${a.signals.length} signal(s))`);
      for (const note of notes) console.log(`             note: ${note}`);
      continue;
    }

    failed += 1;
    console.log(`  DIFFERS  ${name}`);
    for (const problem of problems) console.log(`             ${problem}`);
  }

  // A session the reference corpus does not have is one the reader made up.
  for (const name of [...other.keys()].sort()) {
    if (claude.has(name)) continue;
    failed += 1;
    console.log(`  DIFFERS  ${name}`);
    console.log("             not in the Claude Code corpus");
  }
}

console.log(
  failed === 0
    ? `\n${claude.size} session(s) x ${ADAPTERS.length} adapter(s): every transcript format of the same work agrees.`
    : `\n${failed} session(s) differ between transcript formats.`,
);
process.exit(failed === 0 ? 0 : 1);
