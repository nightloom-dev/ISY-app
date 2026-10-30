import { createHmac, timingSafeEqual } from "node:crypto";

/** Actions the analysis reacts to. Everything else is noise. */
const ANALYZED_ACTIONS = new Set(["opened", "synchronize", "reopened", "ready_for_review"]);

/** Actions that only move a pull request's state. `reopened` is in both sets. */
const STATE_ACTIONS = new Set(["closed", "reopened"]);

declare module "fastify" {
  interface FastifyRequest {
    /** Exactly the bytes the client sent — the webhook signature covers those, not the parsed body. */
    rawBody?: Buffer;
  }
}

export interface AnalyzePrPayload {
  repoFullName: string;
  prNumber: number;
  prHeadSha: string;
  installationId: number;
  /** Head branch, for the fallback when no SHA matches. */
  branch: string;
  /** Cached on the Analysis row: the UI lists pull requests by title, not by number. */
  prTitle: string;
  /** ISO string: the payload is stored as JSON, which has no date type. */
  prCreatedAt: string;
  /**
   * The author's login when the head lives in another repository, null when it
   * is the base repository's own. A fork's branch name and commits are its
   * owner's to choose, so either could match sessions of the base repository's
   * own people — who pass `matching.ts:withRepoAccess` — into a comment and a
   * report link on a stranger's pull request. Only this login's sessions may
   * join one. Absent only on a payload stored before forks were told apart,
   * which `queue.ts:analyzePr` settles with GitHub.
   */
  forkAuthor?: string | null;
}

/** Checks `X-Hub-Signature-256` against the raw body. */
export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header) return false;
  const digest = createHmac("sha256", secret).update(body).digest("hex");
  const expected = Buffer.from(`sha256=${digest}`);
  const received = Buffer.from(header);
  // timingSafeEqual throws on differing lengths, so the length check has to come first.
  return expected.length === received.length && timingSafeEqual(expected, received);
}

interface PullRequestEvent {
  action?: string;
  number?: number;
  pull_request?: {
    draft?: boolean;
    merged?: boolean;
    created_at?: string;
    title?: string;
    head?: { sha?: string; ref?: string; repo?: { full_name?: string } | null };
    user?: { login?: string };
  };
  repository?: { full_name?: string };
  installation?: { id?: number };
}

/**
 * Turns a `pull_request` event into a job payload, or `undefined` when the event
 * is not worth queueing.
 */
export function analyzePrJob(event: unknown): AnalyzePrPayload | undefined {
  const {
    action,
    number,
    pull_request: pullRequest,
    repository,
    installation,
  } = (event ?? {}) as PullRequestEvent;

  if (!action || !ANALYZED_ACTIONS.has(action)) return undefined;
  // Drafts stay silent until they are marked ready.
  if (pullRequest?.draft && action !== "ready_for_review") return undefined;

  const repoFullName = repository?.full_name;
  const prHeadSha = pullRequest?.head?.sha;
  // Both come with the event, which saves the worker a GET /pulls/{n}.
  const branch = pullRequest?.head?.ref;
  const prCreatedAt = pullRequest?.created_at;
  const installationId = installation?.id;
  // A deleted fork arrives with `head.repo: null`, so anything but the base's own
  // name counts as a fork.
  const fromFork = pullRequest?.head?.repo?.full_name?.toLowerCase() !== repoFullName?.toLowerCase();
  const author = pullRequest?.user?.login;
  if (
    (fromFork && !author) ||
    !repoFullName ||
    !prHeadSha ||
    !branch ||
    !prCreatedAt ||
    typeof number !== "number" ||
    typeof installationId !== "number"
  ) {
    return undefined;
  }

  return {
    repoFullName,
    prNumber: number,
    prHeadSha,
    installationId,
    branch,
    prCreatedAt,
    // Not part of the required set: a title is a label, and a missing one is no
    // reason to skip an analysis.
    prTitle: pullRequest?.title ?? "",
    forkAuthor: fromFork ? author : null,
  };
}

/**
 * The pull request this event shows as a draft. A draft is not analysed, and an
 * upload must not replay the payload stored before it became one either: that
 * payload's head goes stale with the next push. `ready_for_review` stores a
 * fresh one.
 */
export function draftPr(event: unknown): { repoFullName: string; prNumber: number } | undefined {
  const { number, pull_request: pullRequest, repository } = (event ?? {}) as PullRequestEvent;
  const repoFullName = repository?.full_name;
  if (pullRequest?.draft !== true || !repoFullName || typeof number !== "number") return undefined;
  return { repoFullName, prNumber: number };
}

export type PrState = "open" | "closed" | "merged";

export interface PrStateEvent {
  repoFullName: string;
  prNumber: number;
  state: PrState;
}

/**
 * The same `pull_request` event read for state instead of for work. Kept apart
 * from `analyzePrJob` because closing a pull request is not a reason to analyse
 * one — and `reopened` is both, so the caller runs the two independently.
 */
export function prStateEvent(event: unknown): PrStateEvent | undefined {
  const { action, number, pull_request: pullRequest, repository } = (event ?? {}) as PullRequestEvent;

  if (!action || !STATE_ACTIONS.has(action)) return undefined;

  const repoFullName = repository?.full_name;
  if (!repoFullName || typeof number !== "number") return undefined;

  return {
    repoFullName,
    prNumber: number,
    // GitHub has no "merged" action: a merge arrives as a close with the flag set.
    state: action === "reopened" ? "open" : pullRequest?.merged ? "merged" : "closed",
  };
}
