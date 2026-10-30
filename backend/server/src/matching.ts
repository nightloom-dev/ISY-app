import type { Octokit } from "@octokit/rest";
import { prisma } from "./db.js";
import type { Session } from "./generated/prisma/client.js";
import { isCollaborator } from "./github.js";

/** How far before the PR was opened the branch fallback still accepts a session. */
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

/** The branch fallback only counts when no SHA matched — first hit wins. */
export function pickMatch(byShas: Session[], byBranch: Session[]): Match {
  if (byShas.length > 0) return { sessions: byShas, matchedBy: "sha" };
  if (byBranch.length > 0) return { sessions: byBranch, matchedBy: "branch" };
  return { sessions: [], matchedBy: "none" };
}

/**
 * Sessions of every linked account whose work landed in this PR. The author of
 * the session is not part of the query; whether they may be in it at all is
 * `withRepoAccess`, asked of GitHub afterwards.
 *
 * ponytail: `recentShas` is matched with an array overlap and has no GIN index,
 * and the commit marks with one containment test per commit of the pull request —
 * fine while a repository holds thousands of sessions, not millions. 5000 sessions
 * with 5 marks each cost a 250-commit pull request about 4 s instead of 1, and a
 * 5-commit one 120 ms instead of 35. A GIN index on `commits` is the way up.
 */
/**
 * A session that edited nothing has nothing to say about a pull request, so it
 * never joins one. `null` is "not parsed yet" and stays in: `queue.ts:analyzePr`
 * asks stage 0 before it uses the session, and the answer is written back.
 */
const TOUCHED_FILES = { OR: [{ hasFileEdits: null }, { hasFileEdits: true }] };

/**
 * The repository is compared without case: a session names it the way its clone
 * URL spelled it, the webhook the way GitHub does, and GitHub clones either.
 */
export async function matchSessions(input: MatchInput): Promise<Match> {
  const shas = new Set(input.commitShas);
  const byShas =
    input.commitShas.length === 0
      ? []
      : await prisma.session.findMany({
          where: {
            repoFullName: { equals: input.repoFullName, mode: "insensitive" },
            AND: [
              {
                OR: [
                  { headSha: { in: input.commitShas } },
                  { recentShas: { hasSome: input.commitShas } },
                  // The checkout moves on with the session, the mark stays: past this
                  // the session's own history need not hold the commit any more.
                  ...input.commitShas.map((sha) => ({ commits: { array_contains: [{ sha }] } })),
                ],
              },
              TOUCHED_FILES,
            ],
          },
          orderBy: { endedAt: "asc" },
        }).then((sessions) => sessions.filter((session) => ownHit(session, shas, input.branch)));

  // Typically a force-push: the SHAs the sessions recorded no longer exist.
  const byBranch =
    byShas.length > 0
      ? []
      : await prisma.session.findMany({
          where: {
            repoFullName: { equals: input.repoFullName, mode: "insensitive" },
            branch: input.branch,
            endedAt: { gte: fallbackWindowStart(input.prCreatedAt) },
            ...TOUCHED_FILES,
          },
          orderBy: { endedAt: "asc" },
        });

  return pickMatch(byShas, byBranch);
}

/**
 * Whether a SHA hit is the session's own work. `headSha` and `recentShas` are
 * read from the checkout at upload, and `recentShas` reaches 50 commits back: a
 * session on a branch stacked on this pull request's carries its commits without
 * having made any of them. From another branch only the session's head or one of
 * its commit marks (`routes/sessions.ts:gitMoved`) counts. On the pull request's
 * own branch any hit does, so a session whose last commit was amended away stays
 * in through the commits before it.
 */
function ownHit(session: Session, shas: ReadonlySet<string>, branch: string): boolean {
  if (session.branch === branch || shas.has(session.headSha)) return true;
  const marks = Array.isArray(session.commits) ? (session.commits as { sha?: unknown }[]) : [];
  return marks.some((mark) => typeof mark?.sha === "string" && shas.has(mark.sha));
}

/** The sessions of one GitHub login: a fork's pull request takes no one else's. */
export async function authoredBy(login: string, sessions: Session[]): Promise<Session[]> {
  const users = await prisma.user.findMany({
    where: { githubLogin: { equals: login, mode: "insensitive" } },
    select: { id: true },
  });
  const ids = new Set(users.map((user) => user.id));
  return sessions.filter((session) => ids.has(session.userId));
}

/**
 * The matched sessions whose authors work on the repository.
 *
 * The repository a session names is whatever its client sent
 * (`routes/sessions.ts`), so without this anyone who knows a repository's name
 * could have their transcript read into its pull request — into the prompt, the
 * comment ISY posts there and the plan the run spends. It also keeps a
 * stranger's runs off everyone's meter: `auth.ts:reposOf` counts a pool over
 * the repositories its sessions were analysed in, and this is the door into one.
 *
 * Asked by login, which `routes/auth.ts` refreshes at every sign-in; a rename
 * since then reads as no access until the next one — the safe direction.
 */
export async function withRepoAccess(
  octokit: Octokit,
  repoFullName: string,
  sessions: Session[],
): Promise<Session[]> {
  const ids = [...new Set(sessions.map((session) => session.userId))];
  if (ids.length === 0) return sessions;
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, githubLogin: true },
  });

  const allowed = new Set<string>();
  for (const user of users) {
    if (await isCollaborator(octokit, repoFullName, user.githubLogin)) allowed.add(user.id);
  }
  return sessions.filter((session) => allowed.has(session.userId));
}
