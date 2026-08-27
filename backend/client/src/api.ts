import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { GitMetadata } from "./git.js";
import type { CommitMark } from "./state.js";

const gzipAsync = promisify(gzip);

export const UPLOAD_TIMEOUT_MS = 10_000;
export const MAX_BODY_BYTES = 50 * 1024 * 1024;
export const DEFAULT_API_BASE_URL = "https://isy-production.up.railway.app";

export interface UploadPayload {
  sessionId: string;
  /** Which CLI recorded this (§4.5). The server cannot tell Codex from Claude Code. */
  agent?: string;
  contentHash: string;
  startedAt: string;
  endedAt: string;
  claudeVersion: string;
  isyVersion: string;
  git: GitMetadata;
  transcript: string;
  /**
   * How many records the transcript held at each commit this session spans,
   * oldest first. Turns a record index into the commit it belongs to, which is
   * what lets a report say when a decision was made rather than only where.
   */
  commits?: CommitMark[];
}

export type UploadOutcome =
  | { status: "ok"; sessionId?: string; deduplicated?: boolean }
  | { status: "retry"; error: string }
  | { status: "permanent"; error: string };

export interface ApiOptions {
  baseUrl: string;
  token: string;
  timeoutMs?: number;
}

export async function buildTranscriptFields(
  lines: readonly string[],
): Promise<{ contentHash: string; transcript: string }> {
  const jsonl = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  const contentHash = `sha256:${createHash("sha256").update(jsonl).digest("hex")}`;
  const transcript = (await gzipAsync(Buffer.from(jsonl, "utf8"))).toString("base64");
  return { contentHash, transcript };
}

function accepted(body: string): UploadOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { status: "ok" };
  }

  if (typeof parsed !== "object" || parsed === null) return { status: "ok" };
  const record = parsed as { id?: unknown; deduplicated?: unknown };

  return {
    status: "ok",
    sessionId: typeof record.id === "string" ? record.id : undefined,
    deduplicated: record.deduplicated === true,
  };
}

function classify(status: number, body: string): UploadOutcome {
  if (status >= 200 && status < 300) return accepted(body);
  if (status === 401 || status === 403) {
    return { status: "permanent", error: `authentication rejected (${status}), run: isy init` };
  }
  if (status === 413) return { status: "permanent", error: "transcript rejected as too large (413)" };
  if (status === 400 || status === 422) {
    return { status: "permanent", error: `server rejected the payload (${status}) ${body}`.trim() };
  }
  return { status: "retry", error: `server returned ${status} ${body}`.trim() };
}

export async function uploadSession(
  payload: UploadPayload,
  options: ApiOptions,
): Promise<UploadOutcome> {
  const body = await gzipAsync(Buffer.from(JSON.stringify(payload), "utf8"));

  if (body.byteLength > MAX_BODY_BYTES) {
    return {
      status: "permanent",
      error: `compressed body is ${body.byteLength} bytes, above the ${MAX_BODY_BYTES} byte limit`,
    };
  }

  let response: Response;
  try {
    response = await fetch(new URL("/api/v1/sessions", options.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Encoding": "gzip",
        Authorization: `Bearer ${options.token}`,
      },
      body,
      signal: AbortSignal.timeout(options.timeoutMs ?? UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { status: "retry", error: `upload failed: ${reason}` };
  }

  const text = await response.text().catch(() => "");
  return classify(response.status, text.slice(0, 200));
}

export async function verifyToken(
  options: ApiOptions,
): Promise<{ ok: true; githubLogin?: string } | { ok: false; error: string }> {
  let response: Response;
  try {
    response = await fetch(new URL("/api/v1/me", options.baseUrl), {
      headers: { Authorization: `Bearer ${options.token}` },
      signal: AbortSignal.timeout(options.timeoutMs ?? UPLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `could not reach ${options.baseUrl}: ${reason}` };
  }

  if (!response.ok) return { ok: false, error: `token rejected (${response.status})` };

  const parsed: unknown = await response.json().catch(() => undefined);
  const githubLogin =
    typeof parsed === "object" && parsed !== null && "githubLogin" in parsed
      ? String((parsed as { githubLogin: unknown }).githubLogin)
      : undefined;

  return { ok: true, githubLogin };
}
