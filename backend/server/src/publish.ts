import type { Octokit } from "@octokit/rest";
import { prisma } from "./db.js";
import { splitRepo } from "./github.js";
import { MARKER } from "./report.js";

const COMMENTS_PER_PAGE = 100;
/** A comment a human deleted between two runs: recreate instead of failing. */
const COMMENT_GONE_STATUS = new Set([404, 410]);

function isCommentGone(cause: unknown): boolean {
  const status = (cause as { status?: unknown } | null)?.status;
  return typeof status === "number" && COMMENT_GONE_STATUS.has(status);
}

/**
 * A quote-reply copies the marker along with the rest of the body, so the marker
 * alone cannot tell ISY's comment from a human quoting it. Editing someone's
 * comment is worse than posting a second one, hence the author check as well.
 *
 * `performed_via_github_app` is nullable, and a missing one must not turn the
 * recovery scan into a duplicate comment: authorship then falls back to the
 * comment being a bot's, which a human quoting the marker never is.
 */
function isOwnComment(comment: {
  body?: string;
  user?: { type?: string } | null;
  performed_via_github_app?: { id: number } | null;
}): boolean {
  if (!comment.body?.includes(MARKER)) return false;
  const app = comment.performed_via_github_app;
  if (app) return String(app.id) === process.env.GITHUB_APP_ID;
  return comment.user?.type === "Bot";
}

function remember(
  repoFullName: string,
  prNumber: number,
  commentId: number,
  emptied: boolean,
): Promise<unknown> {
  return prisma.prComment.upsert({
    where: { repoFullName_prNumber: { repoFullName, prNumber } },
    create: { repoFullName, prNumber, commentId, emptied },
    update: { commentId, emptied },
  });
}

/**
 * The comment id remembered for this pull request, falling back to a scan for
 * the marker when the row is missing (§6.4 step 1). The scan is what makes the
 * `PrComment` table a cache rather than the source of truth: losing it costs
 * one extra listing, never a duplicate comment.
 *
 * Both the publish and the clear path go through here, so a lost row cannot
 * strand an outdated comment either.
 *
 * ponytail: a pull request ISY has never commented on pays that listing on
 * every run. Caching the miss is only worth it if the API budget complains.
 */
export async function findSticky(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
): Promise<number | undefined> {
  const known = await prisma.prComment.findUnique({
    where: { repoFullName_prNumber: { repoFullName, prNumber } },
    select: { commentId: true },
  });
  if (known) return Number(known.commentId);

  const [owner, repo] = splitRepo(repoFullName);
  const comments = await octokit.paginate(octokit.rest.issues.listComments, {
    owner,
    repo,
    issue_number: prNumber,
    per_page: COMMENTS_PER_PAGE,
  });
  return comments.find(isOwnComment)?.id;
}

async function createComment(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
  body: string,
): Promise<number> {
  const [owner, repo] = splitRepo(repoFullName);
  const created = await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: prNumber,
    body,
  });
  return created.data.id;
}

/**
 * Writes the report into the one comment ISY owns on this pull request (§6.4).
 * Every later run edits that same comment, so a PR under active review keeps a
 * single set of notes instead of a new one per push.
 *
 * `emptied` records whether the body carries findings. A run-summary comment
 * sets it, which is what lets a later silent run skip rewriting the same text.
 */
export async function upsertSticky(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
  existing: number | undefined,
  body: string,
  emptied = false,
): Promise<number> {
  const [owner, repo] = splitRepo(repoFullName);

  let commentId: number;
  if (existing === undefined) {
    commentId = await createComment(octokit, repoFullName, prNumber, body);
  } else {
    try {
      await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing, body });
      commentId = existing;
    } catch (cause) {
      if (!isCommentGone(cause)) throw cause;
      commentId = await createComment(octokit, repoFullName, prNumber, body);
    }
  }

  await remember(repoFullName, prNumber, commentId, emptied);
  return commentId;
}

/**
 * Brings the existing comment down to the "no signals left" text (§6.4 rule 4).
 * Unlike a report, this one is never recreated: a comment a human deleted has
 * nothing left to say, so posting it again would be noise, and the row pointing
 * at it is dead.
 */
export async function clearSticky(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
  existing: number,
  body: string,
): Promise<number | undefined> {
  // Already emptied by an earlier run: rewriting the same bytes only bumps the
  // comment's `updated_at` and spends a write on every later push.
  const known = await prisma.prComment.findUnique({
    where: { repoFullName_prNumber: { repoFullName, prNumber } },
    select: { emptied: true },
  });
  if (known?.emptied) return existing;

  const [owner, repo] = splitRepo(repoFullName);

  try {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing, body });
  } catch (cause) {
    if (!isCommentGone(cause)) throw cause;
    await prisma.prComment.deleteMany({ where: { repoFullName, prNumber } });
    return undefined;
  }

  // The id may have come from the scan rather than the table (§6.4 step 1).
  await remember(repoFullName, prNumber, existing, true);
  return existing;
}
