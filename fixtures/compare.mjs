// Runs every induced session through stage 0 once per CLI: as Claude Code
// stored it, as Kimi CLI would have, as Codex CLI would have. Every file
// describes the same session, so a difference is that CLI's adapter losing or
// inventing something.
//
// Record indices legitimately differ between the two shapes, so this compares
// what the signal actually is — category, file, wording — not where it sat.
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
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
  for (const session of report.sessions) {
    // A Kimi session is a directory (`session-<name>/context.jsonl`), the other
    // two are files, so the name is whichever of the two carries it.
    const name = session.file
      .replace(/^.*session-/, "")
      .replace(/\/[^/]*$/, "")
      .replace(/\.jsonl$/, "");
    byName.set(name, {
      eligible: session.eligible,
      reason: session.reason ?? null,
      knownGapReachable: session.knownGapReachable,
      signals: session.candidates
        .map((c) => `${c.category} ${c.filePath ?? "-"} :: ${c.detail}`)
        .sort(),
    });
  }
  return byName;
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

const signalKey = (signal) => signal.split(" :: ")[0];

const ADAPTERS = [
  { dir: "kimi", label: "Kimi" },
  { dir: "codex", label: "Codex" },
];

const claude = await analyse("induced");
let failed = 0;

for (const adapter of ADAPTERS) {
  const other = await analyse(adapter.dir);
  const allowedFor = KNOWN_DETAIL_DIFFERENCES[adapter.dir] ?? {};
  console.log(`\n${adapter.label} vs Claude Code`);

  for (const name of [...claude.keys()].sort()) {
    const a = claude.get(name);
    const b = other.get(name);

    const problems = [];
    const notes = [];
    if (!b) problems.push(`missing from the ${adapter.label} corpus`);
    else {
      if (a.eligible !== b.eligible) problems.push(`eligible ${a.eligible} vs ${b.eligible}`);
      if (a.reason !== b.reason) problems.push(`reason ${a.reason} vs ${b.reason}`);
      if (a.knownGapReachable !== b.knownGapReachable) {
        problems.push(`knownGapReachable ${a.knownGapReachable} vs ${b.knownGapReachable}`);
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
}

console.log(
  failed === 0
    ? `\n${claude.size} session(s) x ${ADAPTERS.length} adapter(s): every transcript format of the same work agrees.`
    : `\n${failed} session(s) differ between transcript formats.`,
);
process.exit(failed === 0 ? 0 : 1);
