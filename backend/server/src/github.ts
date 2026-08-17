import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";

const PEM_PREFIX = "-----BEGIN";
const COMMITS_PER_PAGE = 100;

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
  const [owner, repo] = repoFullName.split("/");
  if (!owner || !repo) throw new Error(`repository is not owner/repo: ${repoFullName}`);

  const commits = await octokit.paginate(octokit.rest.pulls.listCommits, {
    owner,
    repo,
    pull_number: prNumber,
    per_page: COMMITS_PER_PAGE,
  });
  return commits.map((commit) => commit.sha);
}
