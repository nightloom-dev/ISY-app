import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { DEFAULT_API_BASE_URL, verifyToken } from "../api.js";
import { readConfig, writeConfig } from "../config.js";
import { presentAgents } from "../agents/index.js";
import { installGitHook, postCommitPath } from "../githook.js";
import { logLine } from "../log.js";
import { configPath } from "../paths.js";

function openBrowser(url: string): void {
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    execFile(command, [url], { windowsHide: true }, () => undefined);
  } catch {
    return;
  }
}

async function promptForToken(): Promise<string | undefined> {
  if (!process.stdin.isTTY) return undefined;

  const reader = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await reader.question("Paste the token from that page: ");
    const token = answer.trim();
    return token.length > 0 ? token : undefined;
  } finally {
    reader.close();
  }
}

export async function runInit(options: { token?: string }, cwd: string): Promise<void> {
  const config = await readConfig();
  const baseUrl = config.apiBaseUrl ?? DEFAULT_API_BASE_URL;
  const authUrl = new URL("/auth/github", baseUrl).toString();

  let token = options.token;
  if (!token) {
    console.log(`Opening ${authUrl}`);
    console.log("If the browser does not open, visit that URL yourself.");
    openBrowser(authUrl);
    token = await promptForToken();
  }

  if (!token) {
    throw new Error(`no token provided. Visit ${authUrl}, then run: isy init --token <token>`);
  }

  const verified = await verifyToken({ baseUrl, token });
  if (!verified.ok) throw new Error(verified.error);

  await writeConfig({
    ...config,
    token,
    githubLogin: verified.githubLogin,
    waitlisted: verified.waitlisted || undefined,
  });
  console.log(`Token stored in ${configPath()}`);

  // Hooks go into every CLI actually installed here, and none that is not.
  const agents = await presentAgents();
  if (agents.length === 0) {
    logLine("init: token stored, no supported CLI found");
    console.log("No supported CLI found. Looked for Claude Code, Kimi CLI and Codex CLI.");
  }

  for (const agent of agents) {
    const hook = await agent.installHooks();
    logLine(`init: ${agent.id} hooks ${hook}`);
    console.log(
      hook === "installed"
        ? `Added ${agent.label} hooks (${agent.hooks().map((entry) => entry.event).join(", ")}) in ${agent.configLocation()}`
        : `${agent.label} hooks already present in ${agent.configLocation()}`,
    );
    if (hook === "installed" && agent.afterInstall) console.log(agent.afterInstall);
  }

  // The commit is what starts the loop: it is the first moment the transcript
  // and the SHA it belongs to both exist. Per repository, so this only touches
  // the one the user ran init in.
  const gitHook = await installGitHook(cwd);
  logLine(`init: post-commit hook ${gitHook}`);
  if (gitHook === "not-a-repository") {
    console.log(`${cwd} is not a git repository, so no post-commit hook was added.`);
  } else {
    console.log(
      gitHook === "installed"
        ? `Added the post-commit hook in ${await postCommitPath(cwd)}`
        : `The post-commit hook is already present in ${await postCommitPath(cwd)}`,
    );
  }

  if (verified.githubLogin) console.log(`Signed in as ${verified.githubLogin}`);
  if (verified.waitlisted) {
    console.log("The account is on the ISY waitlist. The hooks are in place: sessions upload once access opens.");
  }
}
