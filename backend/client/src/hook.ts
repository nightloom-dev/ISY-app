import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { claudeConfigDir, claudeSettingsPath } from "./paths.js";

export const HOOK_EVENT = "SessionEnd";
export const HOOK_COMMAND = "npx isy upload --silent";
export const START_HOOK_EVENT = "SessionStart";
export const START_HOOK_COMMAND = "npx isy check --hook";

export const ISY_HOOKS: { event: string; command: string }[] = [
  { event: HOOK_EVENT, command: HOOK_COMMAND },
  { event: START_HOOK_EVENT, command: START_HOOK_COMMAND },
];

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

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${claudeSettingsPath()} is not valid JSON: ${reason}`);
  }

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

function matchers(settings: Record<string, unknown>, event: string): HookMatcher[] {
  const hooks = settings.hooks;
  if (!isObject(hooks)) return [];
  const entries = hooks[event];
  return Array.isArray(entries) ? (entries.filter(isObject) as HookMatcher[]) : [];
}

function hasHook(settings: Record<string, unknown>, event: string, command: string): boolean {
  return matchers(settings, event).some((matcher) =>
    Array.isArray(matcher.hooks) &&
    matcher.hooks.some((entry) => isObject(entry) && entry.command === command),
  );
}

export async function isHookInstalled(): Promise<boolean> {
  const settings = await readSettings();
  return ISY_HOOKS.every((hook) => hasHook(settings, hook.event, hook.command));
}

export async function installedHooks(): Promise<string[]> {
  const settings = await readSettings();
  return ISY_HOOKS.filter((hook) => hasHook(settings, hook.event, hook.command)).map(
    (hook) => hook.event,
  );
}

export async function installHook(): Promise<"installed" | "already-present"> {
  const settings = await readSettings();
  const missing = ISY_HOOKS.filter((hook) => !hasHook(settings, hook.event, hook.command));
  if (missing.length === 0) return "already-present";

  const hooks = isObject(settings.hooks) ? { ...settings.hooks } : {};
  for (const hook of missing) {
    const existing = Array.isArray(hooks[hook.event]) ? [...(hooks[hook.event] as unknown[])] : [];
    existing.push({ hooks: [{ type: "command", command: hook.command }] });
    hooks[hook.event] = existing;
  }

  await writeSettings({ ...settings, hooks });
  return "installed";
}

export async function removeHook(): Promise<"removed" | "absent"> {
  const settings = await readSettings();
  const present = ISY_HOOKS.filter((hook) => hasHook(settings, hook.event, hook.command));
  if (present.length === 0) return "absent";

  const hooks = isObject(settings.hooks) ? { ...settings.hooks } : {};

  for (const hook of present) {
    const kept: unknown[] = [];

    for (const matcher of matchers(settings, hook.event)) {
      if (!Array.isArray(matcher.hooks)) {
        kept.push(matcher);
        continue;
      }
      const remaining = matcher.hooks.filter(
        (entry) => !(isObject(entry) && entry.command === hook.command),
      );
      if (remaining.length > 0) kept.push({ ...matcher, hooks: remaining });
    }

    if (kept.length > 0) hooks[hook.event] = kept;
    else delete hooks[hook.event];
  }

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
