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

/** Client authenticated as the App installation that sent the webhook (§6.1). */
export function installationOctokit(installationId: number): Promise<Octokit> {
  return githubApp().getInstallationOctokit(installationId);
}

/**
 * SHAs of every commit in the PR, oldest first (§6.3).
 *
 * ponytail: GitHub caps this endpoint at 250 commits, so a longer PR loses its
 * oldest ones. Sessions on those commits still reach the branch fallback.
 * Walking the compare API would lift the cap if a real PR ever hits it.
 */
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
 * Paths the pull request touches, without the patch bodies a full diff carries.
 * Used to tell whether a verdict computed earlier can still stand: signals are
 * about files, so a push that touches none of them cannot change one.
 */
export async function prChangedFiles(
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
): Promise<string[]> {
  const [owner, repo] = splitRepo(repoFullName);

  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: prNumber,
    per_page: 100,
  });
  return files.map((file) => file.filename);
}

export function splitRepo(repoFullName: string): [string, string] {
  const [owner, repo] = repoFullName.split("/");
  if (!owner || !repo) throw new Error(`repository is not owner/repo: ${repoFullName}`);
  return [owner, repo];
}

/**
 * The truncation flag reaches the model, so a missing hunk is never read as
 * proof that an edit did not survive into the pull request (§7.4).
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
 * The unified diff of the pull request (§7.4). Without it stage 2 cannot tell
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
  const limit = Number(process.env.ISY_DEEP_MAX_DIFF_CHARS ?? DEFAULT_MAX_DIFF_CHARS);
  // Before the budget, not after: one `npm install` or one screenshot can spend
  // all of it and truncate away the code the review is actually about.
  return truncateDiff(prepareDiff(typeof text === "string" ? text : ""), limit);
}

/**
 * The repository's own settings, read from the branch under review (§10). A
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
