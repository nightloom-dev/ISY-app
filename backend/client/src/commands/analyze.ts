import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { readConfig } from "../config.js";
import { parseLines } from "../parser.js";
import { packageVersion } from "../paths.js";
import { redactTranscriptFile } from "../redact.js";
import { countByCategory, runStage0 } from "../stage0.js";
import type { Stage0Result } from "../stage0.js";
import type { Candidate } from "../types.js";

export const SUPPORTED_STAGES = new Set(["0", "stage0"]);

export interface AnalyzedSession {
  file: string;
  sessionId?: string;
  records: number;
  assistantRecords: number;
  editToolUses: number;
  thinkingBlocks: number;
  eligible: boolean;
  reason?: string;
  knownGapReachable: boolean;
  candidates: Candidate[];
}

export interface AnalyzeReport {
  isyVersion: string;
  stage: string;
  sessions: AnalyzedSession[];
  totals: {
    files: number;
    eligible: number;
    silent: number;
    candidates: number;
    byCategory: Record<string, number>;
  };
}

export async function expandInputs(inputs: readonly string[]): Promise<string[]> {
  const files: string[] = [];

  for (const input of inputs) {
    let info;
    try {
      info = await stat(input);
    } catch {
      throw new Error(`cannot read ${input}`);
    }

    if (info.isDirectory()) {
      for (const entry of await readdir(input)) {
        if (entry.endsWith(".jsonl")) files.push(join(input, entry));
      }
      continue;
    }

    files.push(input);
  }

  return [...new Set(files)].sort();
}

export async function analyzeFiles(
  files: readonly string[],
  extraPatterns: readonly string[] | undefined,
): Promise<AnalyzedSession[]> {
  const sessions: AnalyzedSession[] = [];

  for (const file of files) {
    const { lines } = await redactTranscriptFile(file, { extraPatterns });
    const session = parseLines(lines);
    const result: Stage0Result = runStage0(session);

    sessions.push({
      file,
      sessionId: result.sessionId,
      records: session.records.length,
      assistantRecords: session.meta.assistantRecords,
      editToolUses: session.meta.editToolUses,
      thinkingBlocks: result.thinkingBlocks,
      eligible: result.eligible,
      reason: result.reason,
      knownGapReachable: result.knownGapReachable,
      candidates: result.candidates,
    });
  }

  return sessions;
}

export function buildReport(
  isyVersion: string,
  stage: string,
  sessions: AnalyzedSession[],
): AnalyzeReport {
  const candidates = sessions.flatMap((session) => session.candidates);
  const eligible = sessions.filter((session) => session.eligible);

  return {
    isyVersion,
    stage,
    sessions,
    totals: {
      files: sessions.length,
      eligible: eligible.length,
      silent: eligible.filter((session) => session.candidates.length === 0).length,
      candidates: candidates.length,
      byCategory: countByCategory(candidates),
    },
  };
}

export function formatReport(report: AnalyzeReport): string {
  const lines: string[] = [];

  for (const session of report.sessions) {
    lines.push(`${session.file}`);
    lines.push(
      `  session ${session.sessionId ?? "unknown"} · ${session.records} records · ` +
        `${session.assistantRecords} assistant · ${session.editToolUses} file edits`,
    );

    if (!session.eligible) {
      lines.push(`  gated out: ${session.reason}`);
      lines.push("");
      continue;
    }

    if (session.candidates.length === 0) {
      lines.push("  no candidates");
      lines.push("");
      continue;
    }

    for (const candidate of session.candidates) {
      const where = candidate.filePath ? ` · ${candidate.filePath}` : "";
      lines.push(
        `  [${candidate.weight.toFixed(2)}] ${candidate.category}${where}\n` +
          `        ${candidate.detail}`,
      );
    }
    if (!session.knownGapReachable) {
      lines.push("  note: no thinking blocks, known_gap is unreachable for this session");
    }
    lines.push("");
  }

  const totals = report.totals;
  lines.push(
    `${totals.files} file(s) · ${totals.eligible} eligible · ${totals.silent} silent · ` +
      `${totals.candidates} candidate(s)`,
  );
  for (const [category, count] of Object.entries(totals.byCategory).sort()) {
    lines.push(`  ${String(count).padStart(4)}  ${category}`);
  }
  lines.push("");
  lines.push("cost: 0.00 USD (stage 0 is deterministic, no model calls)");

  return lines.join("\n");
}

export async function runAnalyze(
  options: { files: readonly string[]; stage?: string; json: boolean },
): Promise<void> {
  if (options.files.length === 0) {
    throw new Error("no transcripts given. Usage: isy analyze <file.jsonl|directory> [--stage 0]");
  }

  const stage = options.stage ?? "0";
  if (!SUPPORTED_STAGES.has(stage)) {
    throw new Error(
      `stage '${stage}' is not available offline. Stages 1 and 2 call the model provider and run server-side; use --stage 0`,
    );
  }

  const files = await expandInputs(options.files);
  if (files.length === 0) throw new Error("no .jsonl transcripts found");

  const config = await readConfig();
  const sessions = await analyzeFiles(files, config.extraRedactPatterns);
  const report = buildReport(await packageVersion(), stage, sessions);

  console.log(options.json ? JSON.stringify(report, null, 2) : formatReport(report));
}
