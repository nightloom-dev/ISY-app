import { readdir } from "node:fs/promises";
import { readConfig } from "../config.js";
import { parseTranscriptFile } from "../parser.js";
import { findSessions, packageVersion, projectDir, projectSlug, queueDir } from "../paths.js";

interface QueueCounts {
  pending: number;
  failed: number;
}

interface LatestSessionReport {
  sessionId: string;
  path: string;
  sizeBytes: number;
  modifiedAt: string;
  records: number;
  assistantRecords: number;
  sidechainRecords: number;
  toolUses: number;
  editedFiles: number;
  thinkingBlocks: number;
  malformedLines: number;
  unknownTypes: Record<string, number>;
}

export interface StatusReport {
  version: string;
  tokenConfigured: boolean;
  githubLogin?: string;
  apiBaseUrl: string;
  lastUploadAt?: string;
  queue: QueueCounts;
  project: {
    cwd: string;
    slug: string;
    transcriptDir: string;
    sessions: number;
  };
  latestSession?: LatestSessionReport;
}

const DEFAULT_API = "https://isy.dev";

async function countQueue(): Promise<QueueCounts> {
  let entries: string[];
  try {
    entries = await readdir(queueDir());
  } catch {
    return { pending: 0, failed: 0 };
  }

  let pending = 0;
  let failed = 0;
  for (const entry of entries) {
    if (entry.endsWith(".failed")) failed += 1;
    else if (entry.endsWith(".json")) pending += 1;
  }
  return { pending, failed };
}

export async function collectStatus(cwd: string): Promise<StatusReport> {
  const [version, config, queue, sessions] = await Promise.all([
    packageVersion(),
    readConfig(),
    countQueue(),
    findSessions(cwd),
  ]);

  const report: StatusReport = {
    version,
    tokenConfigured: typeof config.token === "string" && config.token.length > 0,
    githubLogin: config.githubLogin,
    apiBaseUrl: config.apiBaseUrl ?? DEFAULT_API,
    lastUploadAt: config.lastUploadAt,
    queue,
    project: {
      cwd,
      slug: projectSlug(cwd),
      transcriptDir: projectDir(cwd),
      sessions: sessions.length,
    },
  };

  const latest = sessions[0];
  if (latest) {
    const parsed = await parseTranscriptFile(latest.path);
    report.latestSession = {
      sessionId: parsed.sessionId ?? latest.sessionId,
      path: latest.path,
      sizeBytes: latest.sizeBytes,
      modifiedAt: latest.modifiedAt.toISOString(),
      records: parsed.records.length,
      assistantRecords: parsed.meta.assistantRecords,
      sidechainRecords: parsed.meta.sidechainRecords,
      toolUses: parsed.toolUses.length,
      editedFiles: parsed.fileEdits.size,
      thinkingBlocks: parsed.meta.thinkingBlocks,
      malformedLines: parsed.skipped.malformedJson + parsed.skipped.notAnObject,
      unknownTypes: parsed.skipped.unknownTypes,
    };
  }

  return report;
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function row(label: string, value: string): string {
  return `  ${label.padEnd(14)}${value}`;
}

export function formatStatus(report: StatusReport): string {
  const lines: string[] = [`isy ${report.version}`, ""];

  lines.push(
    row(
      "token",
      report.tokenConfigured
        ? `configured${report.githubLogin ? ` (${report.githubLogin})` : ""}`
        : "not configured, run: isy init",
    ),
  );
  lines.push(row("api", report.apiBaseUrl));
  lines.push(row("queue", `${report.queue.pending} pending, ${report.queue.failed} failed`));
  lines.push(row("last upload", report.lastUploadAt ?? "never"));
  lines.push("");
  lines.push(row("project", report.project.cwd));
  lines.push(row("transcripts", report.project.transcriptDir));
  lines.push(row("sessions", String(report.project.sessions)));

  const latest = report.latestSession;
  if (!latest) {
    lines.push("");
    lines.push("  no Claude Code sessions recorded for this directory");
    return lines.join("\n");
  }

  const unknown = Object.entries(latest.unknownTypes)
    .map(([type, count]) => `${type}(${count})`)
    .join(", ");

  lines.push("");
  lines.push(row("latest", latest.sessionId));
  lines.push(row("size", `${humanSize(latest.sizeBytes)}, ${latest.modifiedAt}`));
  lines.push(
    row(
      "records",
      `${latest.records} (${latest.assistantRecords} assistant, ${latest.sidechainRecords} sidechain)`,
    ),
  );
  lines.push(row("tools", `${latest.toolUses} calls, ${latest.editedFiles} files edited`));
  lines.push(row("thinking", `${latest.thinkingBlocks} blocks`));
  lines.push(row("unparsed", latest.malformedLines === 0 ? "none" : `${latest.malformedLines} lines`));
  if (unknown) lines.push(row("unknown types", unknown));

  return lines.join("\n");
}

export async function runStatus(options: { json?: boolean }, cwd: string): Promise<void> {
  const report = await collectStatus(cwd);
  console.log(options.json ? JSON.stringify(report, null, 2) : formatStatus(report));
}
