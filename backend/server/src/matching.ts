import { prisma } from "./db.js";
import type { Session } from "./generated/prisma/client.js";

/** How far before the PR was opened the branch fallback still accepts a session (§6.3). */
const FALLBACK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export interface Match {
  sessions: Session[];
  matchedBy: "sha" | "branch" | "none";
}

export interface MatchInput {
  repoFullName: string;
  branch: string;
  prCreatedAt: Date;
  commitShas: string[];
}

export function fallbackWindowStart(prCreatedAt: Date): Date {
  return new Date(prCreatedAt.getTime() - FALLBACK_WINDOW_MS);
}

/** The branch fallback only counts when no SHA matched — first hit wins (§6.3). */
export function pickMatch(byShas: Session[], byBranch: Session[]): Match {
  if (byShas.length > 0) return { sessions: byShas, matchedBy: "sha" };
  if (byBranch.length > 0) return { sessions: byBranch, matchedBy: "branch" };
  return { sessions: [], matchedBy: "none" };
}

/**
 * Sessions of every linked account whose work landed in this PR (§6.3). Access is
 * granted per repository, so the author of the session is not part of the query.
 *
 * ponytail: `recentShas` is matched with an array overlap and has no GIN index —
 * fine while a repository holds thousands of sessions, not millions.
 */
/**
 * A session that edited nothing has nothing to say about a pull request, so it
 * never joins one (§6.3). `null` is "not parsed yet" and stays in: the answer
 * comes from the first cascade that reads the transcript, which writes it back.
 */
const TOUCHED_FILES = { OR: [{ hasFileEdits: null }, { hasFileEdits: true }] };

export async function matchSessions(input: MatchInput): Promise<Match> {
  const byShas =
    input.commitShas.length === 0
      ? []
      : await prisma.session.findMany({
          where: {
            repoFullName: input.repoFullName,
            AND: [
              {
                OR: [
                  { headSha: { in: input.commitShas } },
                  { recentShas: { hasSome: input.commitShas } },
                ],
              },
              TOUCHED_FILES,
            ],
          },
          orderBy: { endedAt: "asc" },
        });

  // Typically a force-push: the SHAs the sessions recorded no longer exist.
  const byBranch =
    byShas.length > 0
      ? []
      : await prisma.session.findMany({
          where: {
            repoFullName: input.repoFullName,
            branch: input.branch,
            endedAt: { gte: fallbackWindowStart(input.prCreatedAt) },
            ...TOUCHED_FILES,
          },
          orderBy: { endedAt: "asc" },
        });

  return pickMatch(byShas, byBranch);
}
