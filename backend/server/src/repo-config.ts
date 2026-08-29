import type { FastifyBaseLogger } from "fastify";
import type { Candidate, SignalCategory } from "isy/types";
import { parse } from "yaml";
import { DEFAULT_THRESHOLDS } from "./gate.js";
import type { Thresholds } from "./gate.js";
import type { Signal } from "./stage2.js";

/** The file, at the root of the pull request's branch (§10). */
export const CONFIG_PATH = ".isy.yml";

/** Every category the pipeline knows, in the order the settings screen lists them. */
export const CATEGORIES: readonly SignalCategory[] = [
  "abandoned_approach",
  "unverified_assumption",
  "known_gap",
  "test_modified_to_pass",
  "external_dependency",
  "unverified_fix",
  "error_suppressed",
  "destructive_command",
  "user_correction_ignored",
  "stale_context",
];

export interface RepoConfig {
  /** ISY does nothing at all on this repository (§11.1). */
  disabled: boolean;
  /**
   * The categories that may reach the pull request. `undefined` means the file
   * said nothing, which is not the same as `categories: []` — an empty list is
   * a repository asking for every category to be silenced, and it is honoured.
   */
  categories?: ReadonlySet<SignalCategory>;
  thresholds: Thresholds;
  ignorePaths: readonly string[];
}

export const DEFAULT_CONFIG: RepoConfig = {
  disabled: false,
  thresholds: DEFAULT_THRESHOLDS,
  ignorePaths: [],
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A number the config may set, or the default when it is missing or nonsense. */
function bounded(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function readCategories(
  value: unknown,
  log: FastifyBaseLogger | undefined,
): ReadonlySet<SignalCategory> | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    log?.warn({ config: CONFIG_PATH }, "categories is not a list, every category stays enabled");
    return undefined;
  }

  const known = new Set<SignalCategory>();
  for (const entry of value) {
    if (typeof entry === "string" && (CATEGORIES as readonly string[]).includes(entry)) {
      known.add(entry as SignalCategory);
      continue;
    }
    // A typo that silently re-enables a category the repository meant to switch
    // off is the failure worth a line in the log (§10).
    log?.warn({ config: CONFIG_PATH, entry }, "unknown category in .isy.yml, ignored");
  }
  return known;
}

function readStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

/**
 * The repository's own settings, or the defaults. Every failure — broken YAML,
 * a scalar where a map belongs, a threshold out of range — falls back rather
 * than throwing: a pull request must never be blocked by its own config (§10).
 */
export function parseRepoConfig(text: string, log?: FastifyBaseLogger): RepoConfig {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (cause) {
    log?.warn({ err: cause, config: CONFIG_PATH }, "unreadable .isy.yml, running on defaults");
    return DEFAULT_CONFIG;
  }

  const root = asRecord(raw);
  if (!root) return DEFAULT_CONFIG;

  const thresholds = asRecord(root.thresholds) ?? {};
  return {
    disabled: root.disabled === true,
    categories: readCategories(root.categories, log),
    thresholds: {
      publishConfidence: bounded(
        thresholds.publish_confidence,
        DEFAULT_THRESHOLDS.publishConfidence,
        0,
        1,
      ),
      displayConfidence: bounded(
        thresholds.display_confidence,
        DEFAULT_THRESHOLDS.displayConfidence,
        0,
        1,
      ),
      maxSignals: Math.round(bounded(thresholds.max_signals, DEFAULT_THRESHOLDS.maxSignals, 1, 50)),
    },
    ignorePaths: readStrings(root.ignore_paths),
  };
}

/** Stand-ins held while the single stars translate, so `**` survives them. */
// Escaped, never raw bytes: a NUL in the source makes git treat the file as binary.
const ANY_DIRS = "\u0000";
const ANY = "\u0001";

// ponytail: one regular expression per glob — `**` crosses separators, `*` and
// `?` do not. Enough for the two shapes §10 documents, `vendor/**` and
// `**/*.generated.*`; reach for a matcher library only when a repository turns
// up needing brace expansion or negation.
function globToRegExp(glob: string): RegExp {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    // `**/` is zero or more directories, so `**/x.ts` has to match a bare `x.ts` too.
    .replace(/\*\*\//g, ANY_DIRS)
    .replace(/\*\*/g, ANY)
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .split(ANY_DIRS)
    .join("(?:.*/)?")
    .split(ANY)
    .join(".*");
  return new RegExp(`^${source}$`);
}

/** Paths arrive from a model reading a transcript, so they are normalised first. */
function normalizePath(path: string): string {
  return path.replace(/^\.?\/+/, "");
}

export function pathIgnored(path: string, config: RepoConfig): boolean {
  const normalized = normalizePath(path);
  return config.ignorePaths.some((glob) => globToRegExp(normalizePath(glob)).test(normalized));
}

function categoryEnabled(category: string, config: RepoConfig): boolean {
  return config.categories === undefined || config.categories.has(category as SignalCategory);
}

/**
 * Whether a finding is this repository's business at all. Applied to stage 0
 * candidates before the model stages — a category nobody wants must not pay for
 * a triage call, nor push the weight over the deep-analysis floor — and again
 * to the signals stage 2 returns, because the model names its own categories.
 */
export function candidateAllowed(candidate: Candidate, config: RepoConfig): boolean {
  if (!categoryEnabled(candidate.category, config)) return false;
  return candidate.filePath === undefined || !pathIgnored(candidate.filePath, config);
}

/** A signal about ignored files only is dropped; one with no file at all is not. */
export function signalAllowed(signal: Signal, config: RepoConfig): boolean {
  if (!categoryEnabled(signal.category, config)) return false;
  return signal.files.length === 0 || !signal.files.every((file) => pathIgnored(file, config));
}

/**
 * One developer's own settings, on top of whatever the repository says. Every
 * field is optional and every field only takes away: this layer can raise a
 * threshold or drop a category, never the other way round. A repository that
 * switched a category off cannot be talked back into it by an account setting.
 *
 * Stored in `User.settings` under the same names `.isy.yml` uses, so the person
 * who reads both files is learning one vocabulary rather than two.
 */
export interface UserSettings {
  disabled: boolean;
  categories?: ReadonlySet<SignalCategory>;
  publishConfidence?: number;
  displayConfidence?: number;
  maxSignals?: number;
  ignorePaths: readonly string[];
}

export const NO_SETTINGS: UserSettings = { disabled: false, ignorePaths: [] };

/** A number the account may set, or nothing at all — an unset field imposes no floor. */
function optionalBounded(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

export function parseUserSettings(value: unknown, log?: FastifyBaseLogger): UserSettings {
  const root = asRecord(value);
  if (!root) return NO_SETTINGS;

  return {
    disabled: root.disabled === true,
    categories: readCategories(root.categories, log),
    publishConfidence: optionalBounded(root.publish_confidence, 0, 1),
    displayConfidence: optionalBounded(root.display_confidence, 0, 1),
    maxSignals: optionalBounded(root.max_signals, 1, 50),
    ignorePaths: readStrings(root.ignore_paths),
  };
}

/** The JSON shape stored in the column, back from the parsed one (for the API). */
export function serializeUserSettings(settings: UserSettings): Record<string, unknown> {
  return {
    ...(settings.disabled ? { disabled: true } : {}),
    ...(settings.categories ? { categories: [...settings.categories] } : {}),
    ...(settings.publishConfidence === undefined
      ? {}
      : { publish_confidence: settings.publishConfidence }),
    ...(settings.displayConfidence === undefined
      ? {}
      : { display_confidence: settings.displayConfidence }),
    ...(settings.maxSignals === undefined ? {} : { max_signals: settings.maxSignals }),
    ...(settings.ignorePaths.length > 0 ? { ignore_paths: [...settings.ignorePaths] } : {}),
  };
}

/**
 * A repository's own config as JSON, in the same vocabulary the file uses. Only
 * the settings screen needs it: the pipeline passes `RepoConfig` around as an
 * object, and nothing else ever serialises one.
 *
 * `categories: null` is the file saying nothing, which leaves every category
 * enabled — not the same as `[]`, which silences all of them.
 */
export function serializeRepoConfig(config: RepoConfig): Record<string, unknown> {
  return {
    disabled: config.disabled,
    categories: config.categories ? [...config.categories] : null,
    thresholds: {
      publish_confidence: config.thresholds.publishConfidence,
      display_confidence: config.thresholds.displayConfidence,
      max_signals: config.thresholds.maxSignals,
    },
    ignore_paths: [...config.ignorePaths],
  };
}

/**
 * Several people can have sessions on one pull request, and the comment is
 * shared. So the accounts are combined towards the most permissive answer: a
 * category is hidden only when everyone hid it, a threshold applies only when
 * everyone raised it. Otherwise one developer's quiet preferences would silence
 * a finding for a colleague who never asked for that.
 */
export function combineUserSettings(all: readonly UserSettings[]): UserSettings {
  if (all.length === 0) return NO_SETTINGS;

  const categories = all.some((one) => one.categories === undefined)
    ? undefined
    : new Set(all.flatMap((one) => [...(one.categories ?? [])]));

  const lowest = (pick: (one: UserSettings) => number | undefined): number | undefined => {
    const values = all.map(pick);
    return values.some((value) => value === undefined)
      ? undefined
      : Math.min(...(values as number[]));
  };

  return {
    disabled: all.every((one) => one.disabled),
    categories,
    publishConfidence: lowest((one) => one.publishConfidence),
    displayConfidence: lowest((one) => one.displayConfidence),
    maxSignals: all.some((one) => one.maxSignals === undefined)
      ? undefined
      : Math.max(...all.map((one) => one.maxSignals as number)),
    // Ignored only where everyone agrees, compared as written: two globs that
    // happen to cover the same files are still two different rules.
    ignorePaths: all[0]!.ignorePaths.filter((glob) =>
      all.every((one) => one.ignorePaths.includes(glob)),
    ),
  };
}

/** The repository's settings, narrowed by the account's. Never widened (§10). */
export function narrow(base: RepoConfig, user: UserSettings): RepoConfig {
  const categories =
    base.categories === undefined
      ? user.categories
      : user.categories === undefined
        ? base.categories
        : new Set([...base.categories].filter((category) => user.categories!.has(category)));

  return {
    disabled: base.disabled || user.disabled,
    categories,
    thresholds: {
      publishConfidence: Math.max(base.thresholds.publishConfidence, user.publishConfidence ?? 0),
      displayConfidence: Math.max(base.thresholds.displayConfidence, user.displayConfidence ?? 0),
      maxSignals: Math.min(base.thresholds.maxSignals, user.maxSignals ?? Number.MAX_SAFE_INTEGER),
    },
    ignorePaths: [...base.ignorePaths, ...user.ignorePaths],
  };
}
