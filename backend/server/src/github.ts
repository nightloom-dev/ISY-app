import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import { stripLockfiles } from "./lockfiles.js";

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
export function truncateDiff(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: `${text.slice(0, limit)}\n…[diff truncated]`, truncated: true };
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
  // Before the budget, not after: one `npm install` can spend all of it on a
  // lock file and truncate away the code the review is actually about.
  return truncateDiff(stripLockfiles(typeof text === "string" ? text : ""), limit);
}
