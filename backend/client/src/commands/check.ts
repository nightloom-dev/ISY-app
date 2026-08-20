import { detectAgent, presentAgents } from "../agents/index.js";
import type { AgentId } from "../agents/index.js";
import { DEFAULT_API_BASE_URL, verifyToken } from "../api.js";
import { readConfig } from "../config.js";
import { packageVersion } from "../paths.js";
import { countQueue } from "../queue.js";

export const PING_TIMEOUT_MS = 3_000;

export interface AgentStatus {
  id: AgentId;
  label: string;
  missingHooks: string[];
}

export interface CheckReport {
  ok: boolean;
  configured: boolean;
  version: string;
  githubLogin?: string;
  apiBaseUrl: string;
  /** Agents installed on this machine. An absent CLI is not a problem to report. */
  agents: AgentStatus[];
  /** Flattened for display, labelled once more than one agent is installed. */
  missingHooks: string[];
  queue: { pending: number; failed: number };
  lastUploadAt?: string;
  api?: string;
  action?: string;
}

export function relativeTime(iso: string | undefined, now: number): string {
  if (!iso) return "never";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "never";

  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / (60 * 24))}d ago`;
}

export async function collectCheck(options: { ping?: boolean } = {}): Promise<CheckReport> {
  const [version, config, queue, installed] = await Promise.all([
    packageVersion(),
    readConfig(),
    countQueue(),
    presentAgents(),
  ]);

  const apiBaseUrl = config.apiBaseUrl ?? DEFAULT_API_BASE_URL;

  const agents: AgentStatus[] = [];
  for (const agent of installed) {
    const present = await agent.hooksInstalled();
    agents.push({
      id: agent.id,
      label: agent.label,
      missingHooks: agent.hooks().map((hook) => hook.event).filter((event) => !present.includes(event)),
    });
  }

  // With one CLI installed the event name alone is unambiguous; with two it is not.
  const missingHooks = agents.flatMap((entry) =>
    entry.missingHooks.map((event) => (agents.length > 1 ? `${entry.label} ${event}` : event)),
  );

  const token = typeof config.token === "string" && config.token.length > 0 ? config.token : undefined;

  const report: CheckReport = {
    ok: false,
    configured: token !== undefined,
    version,
    githubLogin: config.githubLogin,
    apiBaseUrl,
    agents,
    missingHooks,
    queue,
    lastUploadAt: config.lastUploadAt,
  };

  if (!token) {
    report.action = "run: isy init";
    return report;
  }

  if (options.ping) {
    const verified = await verifyToken({
      baseUrl: apiBaseUrl,
      token,
      timeoutMs: PING_TIMEOUT_MS,
    });
    report.api = verified.ok ? "ok" : verified.error;
    if (verified.ok && verified.githubLogin) report.githubLogin = verified.githubLogin;
  }

  if (missingHooks.length > 0) report.action = "run: isy init";
  report.ok = missingHooks.length === 0 && (report.api === undefined || report.api === "ok");

  return report;
}

export function series(items: readonly string[], conjunction = "and"): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${conjunction} ${items[items.length - 1]}`;
}

/** "SessionStart hook missing", or per CLI once more than one is installed. */
function missingDescription(report: CheckReport): string | undefined {
  const incomplete = report.agents.filter((agent) => agent.missingHooks.length > 0);
  if (incomplete.length === 0) return undefined;

  const labelled = report.agents.length > 1;
  return incomplete
    .map((agent) => {
      const noun = agent.missingHooks.length > 1 ? "hooks" : "hook";
      const events = series(agent.missingHooks);
      return labelled ? `${agent.label} ${events} ${noun} missing` : `${events} ${noun} missing`;
    })
    .join(" · ");
}

export function formatCheck(report: CheckReport, now: number): string {
  if (!report.configured) {
    return `ISY ${report.version} is not configured — run: isy init`;
  }

  const parts: string[] = [report.ok ? `ISY ${report.version} active` : `ISY ${report.version}`];
  if (report.githubLogin) parts.push(report.githubLogin);

  parts.push(missingDescription(report) ?? "hooks ok");

  if (report.api) parts.push(report.api === "ok" ? "api ok" : `api unreachable (${report.api})`);
  parts.push(`last upload ${relativeTime(report.lastUploadAt, now)}`);

  if (report.queue.pending > 0) parts.push(`${report.queue.pending} queued`);
  if (report.queue.failed > 0) parts.push(`${report.queue.failed} gave up`);
  if (report.action) parts.push(report.action);

  return parts.join(" · ");
}

export async function runCheck(
  options: { json?: boolean; hook?: boolean; ping?: boolean; agent?: string },
): Promise<void> {
  if (!options.hook) {
    const report = await collectCheck({ ping: options.ping });
    console.log(options.json ? JSON.stringify(report, null, 2) : formatCheck(report, Date.now()));
    return;
  }

  // A SessionStart hook must never delay or break the session it announces (§4.2):
  // no network, and any failure means silence rather than a broken launch.
  try {
    const report = await collectCheck();
    // Each CLI shows a line its own way: Claude and Codex render systemMessage
    // from stdout, Kimi discards it and needs the terminal written to directly.
    await detectAgent(undefined, options.agent).deliver(formatCheck(report, Date.now()), "SessionStart");
  } catch {
    return;
  }
}
