import { DEFAULT_API_BASE_URL, verifyToken } from "../api.js";
import { readConfig } from "../config.js";
import { ISY_HOOKS, installedHooks } from "../hook.js";
import { packageVersion } from "../paths.js";
import { countQueue } from "../queue.js";

export const PING_TIMEOUT_MS = 3_000;

export interface CheckReport {
  ok: boolean;
  configured: boolean;
  version: string;
  githubLogin?: string;
  apiBaseUrl: string;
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
  const [version, config, queue, present] = await Promise.all([
    packageVersion(),
    readConfig(),
    countQueue(),
    installedHooks(),
  ]);

  const apiBaseUrl = config.apiBaseUrl ?? DEFAULT_API_BASE_URL;
  const missingHooks = ISY_HOOKS.map((hook) => hook.event).filter(
    (event) => !present.includes(event),
  );

  const token = typeof config.token === "string" && config.token.length > 0 ? config.token : undefined;

  const report: CheckReport = {
    ok: false,
    configured: token !== undefined,
    version,
    githubLogin: config.githubLogin,
    apiBaseUrl,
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

export function formatCheck(report: CheckReport, now: number): string {
  if (!report.configured) {
    return `ISY ${report.version} is not configured — run: isy init`;
  }

  const parts: string[] = [report.ok ? `ISY ${report.version} active` : `ISY ${report.version}`];
  if (report.githubLogin) parts.push(report.githubLogin);

  if (report.missingHooks.length > 0) {
    parts.push(`${report.missingHooks.join(" and ")} hook missing`);
  } else {
    parts.push("hooks ok");
  }

  if (report.api) parts.push(report.api === "ok" ? "api ok" : `api unreachable (${report.api})`);
  parts.push(`last upload ${relativeTime(report.lastUploadAt, now)}`);

  if (report.queue.pending > 0) parts.push(`${report.queue.pending} queued`);
  if (report.queue.failed > 0) parts.push(`${report.queue.failed} gave up`);
  if (report.action) parts.push(report.action);

  return parts.join(" · ");
}

export async function runCheck(
  options: { json?: boolean; hook?: boolean; ping?: boolean },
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
    console.log(JSON.stringify({ systemMessage: formatCheck(report, Date.now()) }));
  } catch {
    return;
  }
}
