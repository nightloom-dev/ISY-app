import { readConfig, writeConfig } from "../config.js";
import { removeHook, settingsLocation } from "../hook.js";
import { logLine } from "../log.js";
import { configPath } from "../paths.js";

export async function runLogout(): Promise<void> {
  const config = await readConfig();
  const hadToken = typeof config.token === "string" && config.token.length > 0;

  const { token: _token, githubLogin: _githubLogin, ...rest } = config;
  await writeConfig(rest);

  const hook = await removeHook();
  logLine(`logout: token ${hadToken ? "removed" : "absent"}, hook ${hook}`);

  console.log(hadToken ? `Token removed from ${configPath()}` : "No token was configured");
  console.log(
    hook === "removed" ? `Hook removed from ${settingsLocation()}` : "No ISY hook was installed",
  );
}
