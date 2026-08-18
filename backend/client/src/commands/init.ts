import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { DEFAULT_API_BASE_URL, verifyToken } from "../api.js";
import { readConfig, writeConfig } from "../config.js";
import { ISY_HOOKS, installHook, settingsLocation } from "../hook.js";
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

export async function runInit(options: { token?: string }): Promise<void> {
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

  await writeConfig({ ...config, token, githubLogin: verified.githubLogin });
  const hook = await installHook();

  logLine(`init: token stored, hook ${hook}`);
  console.log(`Token stored in ${configPath()}`);
  console.log(
    hook === "installed"
      ? `Added ${ISY_HOOKS.map((entry) => `"${entry.command}" on ${entry.event}`).join(" and ")} in ${settingsLocation()}`
      : `Hooks already present in ${settingsLocation()}`,
  );
  if (verified.githubLogin) console.log(`Signed in as ${verified.githubLogin}`);
}
