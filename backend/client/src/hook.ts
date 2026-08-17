import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { claudeConfigDir, claudeSettingsPath } from "./paths.js";

export const HOOK_EVENT = "SessionEnd";
export const HOOK_COMMAND = "npx isy upload --silent";

interface HookCommand {
  type?: string;
  command?: string;
  [key: string]: unknown;
}

interface HookMatcher {
  hooks?: HookCommand[];
  [key: string]: unknown;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readSettings(): Promise<Record<string, unknown>> {
  let contents: string;
  try {
    contents = await readFile(claudeSettingsPath(), "utf8");
  } catch {
    return {};
  }

  const parsed: unknown = JSON.parse(contents);
  if (!isObject(parsed)) {
    throw new Error(`${claudeSettingsPath()} does not contain a JSON object`);
  }
  return parsed;
}

async function writeSettings(settings: Record<string, unknown>): Promise<void> {
  const target = claudeSettingsPath();
  await mkdir(dirname(target), { recursive: true });

  const temporary = join(dirname(target), `.settings.json.isy-${process.pid}`);
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
  await rename(temporary, target);
}

function matchers(settings: Record<string, unknown>): HookMatcher[] {
  const hooks = settings.hooks;
  if (!isObject(hooks)) return [];
  const event = hooks[HOOK_EVENT];
  return Array.isArray(event) ? (event.filter(isObject) as HookMatcher[]) : [];
}

function hasIsyHook(settings: Record<string, unknown>): boolean {
  return matchers(settings).some((matcher) =>
    Array.isArray(matcher.hooks) &&
    matcher.hooks.some((entry) => isObject(entry) && entry.command === HOOK_COMMAND),
  );
}

export async function isHookInstalled(): Promise<boolean> {
  return hasIsyHook(await readSettings());
}

export async function installHook(): Promise<"installed" | "already-present"> {
  const settings = await readSettings();
  if (hasIsyHook(settings)) return "already-present";

  const hooks = isObject(settings.hooks) ? { ...settings.hooks } : {};
  const existing = Array.isArray(hooks[HOOK_EVENT]) ? [...(hooks[HOOK_EVENT] as unknown[])] : [];
  existing.push({ hooks: [{ type: "command", command: HOOK_COMMAND }] });

  hooks[HOOK_EVENT] = existing;
  await writeSettings({ ...settings, hooks });
  return "installed";
}

export async function removeHook(): Promise<"removed" | "absent"> {
  const settings = await readSettings();
  if (!hasIsyHook(settings)) return "absent";

  const hooks = isObject(settings.hooks) ? { ...settings.hooks } : {};
  const kept: unknown[] = [];

  for (const matcher of matchers(settings)) {
    if (!Array.isArray(matcher.hooks)) {
      kept.push(matcher);
      continue;
    }
    const remaining = matcher.hooks.filter(
      (entry) => !(isObject(entry) && entry.command === HOOK_COMMAND),
    );
    if (remaining.length > 0) kept.push({ ...matcher, hooks: remaining });
  }

  if (kept.length > 0) hooks[HOOK_EVENT] = kept;
  else delete hooks[HOOK_EVENT];

  const next: Record<string, unknown> = { ...settings };
  if (Object.keys(hooks).length > 0) next.hooks = hooks;
  else delete next.hooks;

  await writeSettings(next);
  return "removed";
}

export function settingsLocation(): string {
  return claudeSettingsPath();
}

export function configDirectory(): string {
  return claudeConfigDir();
}
