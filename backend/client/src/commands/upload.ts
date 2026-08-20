import { detectAgent } from "../agents/index.js";
import type { Agent, AgentId, HookInput } from "../agents/index.js";
import { DEFAULT_API_BASE_URL, buildTranscriptFields, uploadSession } from "../api.js";
import type { ApiOptions, UploadPayload } from "../api.js";
import { readConfig, updateConfig } from "../config.js";
import { collectGitMetadata } from "../git.js";
import type { GitMetadata } from "../git.js";
import { logLine } from "../log.js";
import { parseLines } from "../parser.js";
import { packageVersion } from "../paths.js";
import { MAX_ATTEMPTS, abandon, drop, enqueue, isAbandoned, listPending, recordFailure } from "../queue.js";

export const TOTAL_BUDGET_MS = 30_000;

export type { HookInput } from "../agents/index.js";

export interface UploadReport {
  agent: AgentId;
  sent: number;
  queued: number;
  abandoned: number;
  drained: number;
  deduplicated: boolean;
  skipped?: string;
}

export async function readHookInput(
  stream: NodeJS.ReadStream = process.stdin,
): Promise<HookInput | undefined> {
  if (stream.isTTY) return undefined;

  const chunks: Buffer[] = [];
  const guard = setTimeout(() => stream.destroy(), 2000);
  try {
    for await (const chunk of stream) chunks.push(chunk as Buffer);
  } catch {
    return undefined;
  } finally {
    clearTimeout(guard);
  }

  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (text.length === 0) return undefined;

  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    return parsed as HookInput;
  } catch {
    return undefined;
  }
}

export async function buildPayload(
  agent: Agent,
  transcriptPath: string,
  git: GitMetadata,
  options: { extraPatterns?: readonly string[]; cwd?: string },
  fallbackSessionId: string,
): Promise<UploadPayload> {
  // Whatever the CLI's native format, this comes back Claude-record shaped:
  // the server re-parses the upload with the same parseLines (cascade.ts).
  const lines = await agent.redactedLines(transcriptPath, options);
  const session = parseLines(lines);
  const { contentHash, transcript } = await buildTranscriptFields(lines);
  const now = new Date().toISOString();

  return {
    sessionId: session.sessionId ?? fallbackSessionId,
    contentHash,
    startedAt: session.meta.startedAt ?? now,
    endedAt: session.meta.endedAt ?? now,
    claudeVersion: session.meta.claudeVersion ?? "unknown",
    isyVersion: await packageVersion(),
    git,
    transcript,
  };
}

async function drainQueue(api: ApiOptions, deadline: number, report: UploadReport): Promise<void> {
  for (const item of await listPending()) {
    if (Date.now() >= deadline) return;

    const outcome = await uploadSession(item.entry.payload, api);
    if (outcome.status === "ok") {
      await drop(item);
      report.drained += 1;
      continue;
    }

    if (outcome.status === "permanent") {
      await abandon(item, outcome.error);
      report.abandoned += 1;
      logLine(`upload: abandoned queued session ${item.entry.sessionId}: ${outcome.error}`);
      continue;
    }

    const result = await recordFailure(item, outcome.error);
    if (result === "abandoned") {
      report.abandoned += 1;
      logLine(`upload: gave up on queued session ${item.entry.sessionId}: ${outcome.error}`);
    }
  }
}

export async function runUpload(
  options: { silent: boolean; agent?: string },
  cwd: string,
): Promise<UploadReport> {
  const report: UploadReport = {
    agent: "claude",
    sent: 0,
    queued: 0,
    abandoned: 0,
    drained: 0,
    deduplicated: false,
  };
  const deadline = Date.now() + TOTAL_BUDGET_MS;

  const config = await readConfig();
  if (!config.token) {
    report.skipped = "no token configured, run: isy init";
    logLine(`upload: ${report.skipped}`);
    return report;
  }

  const api: ApiOptions = {
    baseUrl: config.apiBaseUrl ?? DEFAULT_API_BASE_URL,
    token: config.token,
  };

  const hook = await readHookInput();
  const agent = detectAgent(hook, options.agent);
  report.agent = agent.id;

  const workingDir = hook?.cwd ?? cwd;
  const transcriptPath = await agent.transcriptFor(hook, workingDir);

  if (!transcriptPath) {
    report.skipped = `no ${agent.label} transcript found for ${workingDir}`;
    logLine(`upload: ${report.skipped}`);
    await drainQueue(api, deadline, report);
    return report;
  }

  const git = await collectGitMetadata(workingDir);
  if (!git.ok) {
    report.skipped = `${workingDir} is not usable: ${git.reason}`;
    logLine(`upload: ${report.skipped}`);
    await drainQueue(api, deadline, report);
    return report;
  }

  const payload = await buildPayload(
    agent,
    transcriptPath,
    git.metadata,
    { extraPatterns: config.extraRedactPatterns, cwd: workingDir },
    hook?.session_id ?? "unknown",
  );

  if (await isAbandoned(payload.sessionId, payload.contentHash)) {
    report.skipped = `session ${payload.sessionId} was given up on after ${MAX_ATTEMPTS} attempts`;
    logLine(`upload: ${report.skipped}`);
    await drainQueue(api, deadline, report);
    return report;
  }

  const outcome = await uploadSession(payload, api);
  if (outcome.status === "ok") {
    report.sent = 1;
    report.deduplicated = outcome.deduplicated === true;
    await updateConfig({ lastUploadAt: new Date().toISOString() });
  } else if (outcome.status === "retry") {
    await enqueue(payload, outcome.error);
    report.queued = 1;
    logLine(`upload: queued ${payload.sessionId} for retry: ${outcome.error}`);
  } else {
    report.abandoned = 1;
    logLine(`upload: dropped ${payload.sessionId}: ${outcome.error}`);
  }

  await drainQueue(api, deadline, report);
  return report;
}

export function formatUploadReport(report: UploadReport): string {
  if (report.skipped) return `isy: nothing uploaded (${report.skipped})`;

  const parts: string[] = [];
  if (report.sent > 0) parts.push("session uploaded");
  if (report.queued > 0) parts.push("session queued for retry");
  if (report.drained > 0) parts.push(`${report.drained} queued session(s) sent`);
  if (report.abandoned > 0) parts.push(`${report.abandoned} session(s) given up on`);

  return parts.length > 0 ? `isy: ${parts.join(", ")}` : "isy: nothing to upload";
}

// The client never sees the analysis itself: a job is created when a pull request
// webhook matches this session by commit SHA (§6.3), which can be minutes later or
// never. The alert says what actually happened, not what we hope happens next.
export function formatUploadAlert(report: UploadReport): string | undefined {
  if (report.skipped) return undefined;

  const parts: string[] = [];
  if (report.sent > 0) {
    parts.push(
      report.deduplicated
        ? "session already uploaded, nothing new to analyse"
        : "session uploaded, analysis runs when it reaches a pull request",
    );
  }
  if (report.drained > 0) parts.push(`${report.drained} queued session(s) sent`);
  if (report.queued > 0) parts.push("upload failed, queued for retry");
  if (report.abandoned > 0) parts.push(`${report.abandoned} session(s) given up on`);

  return parts.length > 0 ? `ISY: ${parts.join(" · ")}` : undefined;
}
