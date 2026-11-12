import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import type { FastifyBaseLogger } from "fastify";
import { prepareDiff } from "./noise.js";
import { CONFIG_PATH, DEFAULT_CONFIG, parseRepoConfig } from "./repo-config.js";
import type { RepoConfig } from "./repo-config.js";

const PEM_PREFIX = "-----BEGIN";
const COMMITS_PER_PAGE = 100;
const DEFAULT_MAX_DIFF_CHARS = 400_000;
/** GitHub refuses the diff of an oversized or unborn pull request with these. */
const DIFF_UNAVAILABLE_STATUS = new Set([404, 406, 422]);

/** Characters of the pull request diff stage 2 is given at most. */
export function deepMaxDiffChars(): number {
  return Number(process.env.ISY_DEEP_MAX_DIFF_CHARS ?? DEFAULT_MAX_DIFF_CHARS);
}

let app: App<{ Octokit: typeof Octokit }> | undefined;

/**
 * Most PaaS dashboards mangle the newlines of a multiline value, so the key is
 * stored base64-encoded there and as a plain PEM locally (README).
 */
function privateKey(): string {
  const raw = process.env.GITHUB_APP_PRIVATE_KEY;
  if (!raw) throw new Error("GITHUB_APP_PRIVATE_KEY is not set");
  return raw.startsWith(PEM_PREFIX) ? raw : Buffer.from(raw, "base64").toString("utf8");
}

function githubApp(): App<{ Octokit: typeof Octokit }> {
  if (app) return app;
  const appId = process.env.GITHUB_APP_ID;
  if (!appId) throw new Error("GITHUB_APP_ID is not set");
  // The Octokit of @octokit/rest, not the bare core one: we need `paginate`.
  app = new App({ appId, privateKey: privateKey(), Octokit });
  return app;
}

/** Client authenticated as the App installation that sent the webhook. */
export function installationOctokit(installationId: number): Promise<Octokit> {
  return githubApp().getInstallationOctokit(installationId);
}

/**
 * SHAs of every commit in the PR, oldest first.
 *
 * ponytail: GitHub caps this endpoint at 250 commits, so a longer PR loses its
 * oldest ones. Sessions on those commits still reach the branch fallback.
 * Walking the compare API would lift the cap if a real PR ever hits it.
 */
/**
 * `AnalyzePrPayload.forkAuthor` read off the pull request itself, for a payload
 * stored before the webhook carried it. An author GitHub does not name matches
 * nobody's sessions, which is the safe way for that to fail.
 */
export async function prForkAuthor(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
): Promise<string | null> {
  const [owner, repo] = splitRepo(repoFullName);
  const { data } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
  const own = data.head.repo?.full_name?.toLowerCase() === repoFullName.toLowerCase();
  return own ? null : (data.user?.login ?? "");
}

export async function prCommitShas(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
): Promise<string[]> {
  const [owner, repo] = splitRepo(repoFullName);

  const commits = await octokit.paginate(octokit.rest.pulls.listCommits, {
    owner,
    repo,
    pull_number: prNumber,
    per_page: COMMITS_PER_PAGE,
  });
  return commits.map((commit) => commit.sha);
}

/**
 * Whether this GitHub account works on the repository: a direct collaborator, or
 * anyone who can push to it — an owner, a member through a team or the
 * organisation's base permission. Asked with the installation's own token, which
 * needs nothing past the metadata permission every App has.
 *
 * Two questions, because that token sees only half of the answer to the first:
 * without the organisation's Members permission, `checkCollaborator` is 404 for
 * an owner or a team member. The permission level still knows them, but it can't
 * stand alone: on a public repository every GitHub account reads as `read`. So
 * past the direct list only write access counts.
 * ponytail: a read-only member of a private repository reads as no; `repos.get`
 * telling private from public would let `read` count there, if such members
 * ever need their sessions analysed.
 *
 * Only a 404 is "no". Anything else throws, so a GitHub outage retries the job
 * instead of quietly dropping every session from the pull request.
 */
export async function isCollaborator(
  octokit: Octokit,
  repoFullName: string,
  login: string,
): Promise<boolean> {
  const [owner, repo] = splitRepo(repoFullName);
  const notFound = (cause: unknown) => (cause as { status?: unknown } | null)?.status === 404;
  try {
    await octokit.rest.repos.checkCollaborator({ owner, repo, username: login });
    return true;
  } catch (cause) {
    if (!notFound(cause)) throw cause;
  }
  try {
    const { data } = await octokit.rest.repos.getCollaboratorPermissionLevel({
      owner,
      repo,
      username: login,
    });
    return data.permission === "admin" || data.permission === "write";
  } catch (cause) {
    if (notFound(cause)) return false;
    throw cause;
  }
}

/**
 * The App's installation on the repository, or undefined when it is not
 * installed there. Asked as the App itself, so it answers for any repository.
 */
export async function repoInstallationId(repoFullName: string): Promise<number | undefined> {
  const [owner, repo] = splitRepo(repoFullName);
  try {
    const { data } = await githubApp().octokit.rest.apps.getRepoInstallation({ owner, repo });
    return data.id;
  } catch (cause) {
    if ((cause as { status?: unknown } | null)?.status === 404) return undefined;
    throw cause;
  }
}

/**
 * `isCollaborator` for a caller that holds no installation of its own. A
 * repository the App is not installed on has nobody to ask, and reads as no.
 */
export async function worksOn(repoFullName: string, login: string): Promise<boolean> {
  const installationId = await repoInstallationId(repoFullName);
  if (installationId === undefined) return false;
  return isCollaborator(await installationOctokit(installationId), repoFullName, login);
}

export function splitRepo(repoFullName: string): [string, string] {
  const [owner, repo] = repoFullName.split("/");
  if (!owner || !repo) throw new Error(`repository is not owner/repo: ${repoFullName}`);
  return [owner, repo];
}

/**
 * The truncation flag reaches the model, so a missing hunk is never read as
 * proof that an edit did not survive into the pull request.
 */
/**
 * Cuts an oversized diff on a file boundary rather than mid-hunk: half a hunk
 * with no header tells the model a file changed in a way it cannot check, and
 * `survivedToDiff` then reads as false for edits that are right there. A single
 * file larger than the whole budget still gets the blunt cut — there is no
 * boundary left to use.
 */
export function truncateDiff(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };

  let kept = "";
  for (const section of text.split(/^(?=diff --git )/m)) {
    if (kept.length + section.length > limit) break;
    kept += section;
  }

  return {
    text: `${(kept || text.slice(0, limit)).trimEnd()}\n…[diff truncated]`,
    truncated: true,
  };
}

/** Whether a failed diff request is worth degrading over instead of retrying. */
export function isDiffUnavailable(cause: unknown): boolean {
  const status = (cause as { status?: unknown } | null)?.status;
  return typeof status === "number" && DIFF_UNAVAILABLE_STATUS.has(status);
}

/**
 * The unified diff of the pull request. Without it stage 2 cannot tell
 * whether an edit made in the session is still in the code under review.
 */
export async function prDiff(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
): Promise<{ text: string; truncated: boolean }> {
  const [owner, repo] = splitRepo(repoFullName);

  const response = await octokit.rest.pulls.get({
    owner,
    repo,
    pull_number: prNumber,
    mediaType: { format: "diff" },
  });

  // With the diff media type the body is the raw patch, which the types do not model.
  const text = response.data as unknown as string;
  const limit = deepMaxDiffChars();
  // Before the budget, not after: one `npm install` or one screenshot can spend
  // all of it and truncate away the code the review is actually about.
  return truncateDiff(prepareDiff(typeof text === "string" ? text : ""), limit);
}

/**
 * The repository's own settings, read from the branch under review. A
 * repository with no file is the common case, not an error, so a 404 is an
 * empty answer; anything else is logged and also falls back to the defaults,
 * because a pull request must not go unanalysed over its config.
 *
 * The text comes back with the config: the settings screen shows the file the
 * repository actually wrote, not a re-serialised version of what we parsed.
 */
export async function fetchRepoConfigFile(
  octokit: Octokit,
  repoFullName: string,
  ref: string | undefined,
  log: FastifyBaseLogger,
): Promise<{ raw: string | null; config: RepoConfig }> {
  const [owner, repo] = splitRepo(repoFullName);

  let text: string;
  try {
    const response = await octokit.rest.repos.getContent({
      owner,
      repo,
      path: CONFIG_PATH,
      // No ref is the default branch, which is what the settings screen shows:
      // the rules the next pull request will be judged by.
      ...(ref === undefined ? {} : { ref }),
      mediaType: { format: "raw" },
    });
    // With the raw media type the body is the file, which the types do not model.
    text = response.data as unknown as string;
  } catch (cause) {
    const status = (cause as { status?: unknown } | null)?.status;
    if (status !== 404) {
      log.warn({ err: cause, repo: repoFullName, ref }, "could not read .isy.yml, using defaults");
    }
    return { raw: null, config: DEFAULT_CONFIG };
  }

  return typeof text === "string"
    ? { raw: text, config: parseRepoConfig(text, log) }
    : { raw: null, config: DEFAULT_CONFIG };
}

/** The parsed config alone, which is all the analysis needs. */
export async function fetchRepoConfig(
  octokit: Octokit,
  repoFullName: string,
  ref: string,
  log: FastifyBaseLogger,
): Promise<RepoConfig> {
  return (await fetchRepoConfigFile(octokit, repoFullName, ref, log)).config;
}

export interface CodeMatch {
  /** Repository-relative path of the file the match is in. */
  path: string;
  /** The lines around the match, as the search returned them. */
  fragment: string;
}

/**
 * Where a symbol is used across the repository, as snippets rather than files.
 *
 * The `text-match` media type is the whole reason this is affordable: it answers
 * with the lines around each hit, so a call site costs a few hundred characters
 * instead of a whole file. Without it this would be the naive "fetch everything
 * related" that `context.ts` exists to avoid.
 *
 * Two limits the caller has to live with, neither worth working around: the
 * index covers the default branch only, so this is the repository as it stood
 * before the pull request, and code search is rate limited far below the rest of
 * the API. Both are why the result is advisory.
 */
export async function searchCode(
  octokit: Octokit,
  repoFullName: string,
  symbol: string,
  perPage: number,
): Promise<CodeMatch[]> {
  const response = await octokit.rest.search.code({
    q: `${symbol} repo:${repoFullName}`,
    per_page: perPage,
    headers: { accept: "application/vnd.github.text-match+json" },
  });

  const matches: CodeMatch[] = [];
  for (const item of response.data.items) {
    // Present only with the media type above, and not in the published types.
    const fragments = (item as { text_matches?: { fragment?: unknown }[] }).text_matches ?? [];
    for (const match of fragments) {
      if (typeof match.fragment === "string") {
        matches.push({ path: item.path, fragment: match.fragment });
      }
    }
  }
  return matches;
}
