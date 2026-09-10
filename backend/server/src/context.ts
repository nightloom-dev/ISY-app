import type { FastifyBaseLogger } from "fastify";
import type { Octokit } from "@octokit/rest";
import type { ParsedSession } from "isy/types";
import { extname } from "node:path";
import { searchCode } from "./github.js";
import { omitReason } from "./noise.js";

/**
 * The code the change touches and the agent never opened.
 *
 * A transcript says what the agent did; the diff says what landed. Neither says
 * what the rest of the repository expects of the changed code, so a caller left
 * on the old contract is invisible to both — and that is the shape of
 * `unverified_assumption` and `known_gap`.
 *
 * Deliberately not "everything related to the diff". Handing the model every
 * importing file is the naive answer: it costs six figures of tokens and buys
 * dilution. What earns its place is the seam — the declarations this diff
 * changed, and the places outside it that use them. ISY can pick that seam
 * without a model because the transcript records what the agent already read,
 * which is the half a generic reviewer has to guess at.
 *
 * Advisory, never load-bearing: a lookup that fails costs the run nothing.
 */

/** Symbols to look up per analysis. Each one is a search call against GitHub. */
const MAX_SYMBOLS = 8;
/** Uses to keep per symbol. Past a few, the rest say the same thing again. */
const MAX_SITES_PER_SYMBOL = 3;
/** Hard ceiling on the block, whatever the searches return. */
const MAX_CONTEXT_CHARS = 8_000;
/** One snippet, clipped. The search answers with a few hundred characters. */
const MAX_FRAGMENT_CHARS = 600;

/**
 * A name too common to look up. The search would answer with the whole
 * repository, and a hundred uses of `run` is noise wearing the shape of context.
 */
const GENERIC = new Set([
  "main", "init", "test", "setup", "value", "data", "item", "items", "result", "error",
  "config", "options", "props", "state", "index", "default", "handler", "handlers",
  "render", "update", "create", "delete", "list", "parse", "format", "build", "start",
  "stop", "close", "open", "read", "write", "send", "load", "save", "name", "path",
  "type", "types", "utils", "helper", "helpers", "callback", "context", "response",
  "request", "client", "server", "session", "sessions", "user", "users", "file", "files",
]);

/** The shortest name worth searching: below this, every match is a coincidence. */
const MIN_SYMBOL_CHARS = 4;

/**
 * Prose that names a symbol is not a place that uses it. The search indexes the
 * whole default branch, so a mention in the documentation comes back shaped
 * exactly like a call site — nearly half the block on the run that found this,
 * paid for by the token and diluting the real uses beside it.
 */
const PROSE_EXTENSIONS = new Set(["md", "mdx", "markdown", "txt", "rst", "adoc"]);

/** Nothing in here can call the changed declaration. */
function cannotCall(path: string): boolean {
  const lower = path.toLowerCase();
  return PROSE_EXTENSIONS.has(extname(lower).slice(1)) || omitReason(lower) !== undefined;
}

/**
 * Declarations, across the languages a pull request is likely to carry. A parser
 * per language would be the thorough answer and is not worth it here: a missed
 * declaration costs one lookup, and a wrong one drops out downstream when its
 * search returns nothing that survives the filter.
 */
const DECLARATIONS: RegExp[] = [
  /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  /\b(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
  /\b(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /\bdef\s+([A-Za-z_]\w*)/,
  /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
  /\b(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  /\b(?:pub\s+)?(?:struct|trait|enum)\s+([A-Za-z_]\w*)/,
];

export interface ContextSite {
  /** The changed declaration this snippet uses. */
  symbol: string;
  /** Repository-relative path of the file that uses it. */
  path: string;
  /** The lines around the use, as the search returned them. */
  fragment: string;
}

function worthLookingUp(name: string): boolean {
  return name.length >= MIN_SYMBOL_CHARS && !GENERIC.has(name.toLowerCase());
}

/**
 * The declarations this diff changed, the ones whose contract moved first.
 *
 * A name on both sides of the diff is a signature that changed under its
 * callers, which is the case worth a lookup. A name only removed is next: its
 * callers are now calling nothing. A name only added is last, because a brand
 * new declaration usually has no callers to be wrong about.
 */
export function changedSymbols(diff: string): string[] {
  const added = new Set<string>();
  const removed = new Set<string>();

  for (const line of diff.split("\n")) {
    const side = line[0];
    if (side !== "+" && side !== "-") continue;
    // The file headers of a unified diff, not content.
    if (line.startsWith("+++") || line.startsWith("---")) continue;

    const code = line.slice(1);
    for (const pattern of DECLARATIONS) {
      const name = pattern.exec(code)?.[1];
      if (name && worthLookingUp(name)) (side === "+" ? added : removed).add(name);
    }
  }

  const rank = (name: string): number =>
    added.has(name) && removed.has(name) ? 0 : removed.has(name) ? 1 : 2;

  return [...new Set([...removed, ...added])]
    .sort((a, b) => rank(a) - rank(b) || b.length - a.length || a.localeCompare(b))
    .slice(0, MAX_SYMBOLS);
}

/** The files a diff touches, so the model is not handed what it already has. */
export function changedPaths(diff: string): Set<string> {
  const paths = new Set<string>();
  for (const line of diff.split("\n")) {
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (match) {
      paths.add(match[1]!);
      paths.add(match[2]!);
    }
  }
  return paths;
}

function normalize(path: string): string {
  return path.replace(/^\.?\/+/, "");
}

/**
 * Whether the agent opened this file. The transcript records paths as the agent
 * saw them — absolute on its machine, or relative to wherever it was standing —
 * while the search answers in repository-relative ones, so the two are compared
 * by suffix in both directions.
 *
 * ponytail: a bare `index.ts` in the transcript therefore matches every
 * `index.ts` in the repository. That errs toward showing the model less, which
 * is the safe direction for a block whose whole point is to stay small.
 */
export function wasRead(read: ReadonlySet<string>, repoPath: string): boolean {
  const target = normalize(repoPath);
  for (const known of read) {
    const seen = normalize(known);
    if (seen === target || seen.endsWith(`/${target}`) || target.endsWith(`/${seen}`)) {
      return true;
    }
  }
  return false;
}

export function pathsRead(sessions: readonly ParsedSession[]): Set<string> {
  const read = new Set<string>();
  for (const session of sessions) for (const path of session.filesRead) read.add(path);
  return read;
}

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length <= MAX_FRAGMENT_CHARS
    ? trimmed
    : `${trimmed.slice(0, MAX_FRAGMENT_CHARS)}...`;
}

/**
 * What survives the filter: uses of a changed declaration, in files the diff
 * does not carry and the agent never opened. Everything dropped here is either
 * already in the prompt or already known to the agent, and paying twice for it
 * is how a context block turns back into the naive version.
 */
export function selectSites(
  found: readonly ContextSite[],
  read: ReadonlySet<string>,
  changed: ReadonlySet<string>,
  maxChars: number = MAX_CONTEXT_CHARS,
): ContextSite[] {
  const kept: ContextSite[] = [];
  const perSymbol = new Map<string, number>();
  const seen = new Set<string>();
  let chars = 0;

  for (const site of found) {
    const path = normalize(site.path);
    if (changed.has(path) || wasRead(read, path)) continue;
    if (cannotCall(path)) continue;

    const key = `${site.symbol} ${path}`;
    if (seen.has(key)) continue;

    const taken = perSymbol.get(site.symbol) ?? 0;
    if (taken >= MAX_SITES_PER_SYMBOL) continue;

    const fragment = clip(site.fragment);
    if (fragment.length === 0) continue;
    if (chars + fragment.length > maxChars) break;

    seen.add(key);
    perSymbol.set(site.symbol, taken + 1);
    chars += fragment.length;
    kept.push({ symbol: site.symbol, path, fragment });
  }

  return kept;
}

function enabled(): boolean {
  return !/^(0|false)$/i.test(process.env.ISY_CONTEXT ?? "");
}

/**
 * The block as stage 2 receives it. Every failure is swallowed: the search API
 * is rate limited and indexes only the default branch, and neither is a reason
 * to lose an analysis. An empty array is a normal answer.
 */
export async function collectContext(
  octokit: Octokit,
  repoFullName: string,
  diff: string,
  sessions: readonly ParsedSession[],
  log: FastifyBaseLogger,
): Promise<ContextSite[]> {
  if (!enabled()) return [];

  const symbols = changedSymbols(diff);
  if (symbols.length === 0) return [];

  const found: ContextSite[] = [];
  for (const symbol of symbols) {
    try {
      const matches = await searchCode(octokit, repoFullName, symbol, MAX_SITES_PER_SYMBOL * 3);
      for (const match of matches) {
        found.push({ symbol, path: match.path, fragment: match.fragment });
      }
    } catch (error) {
      // Usually the search rate limit, which the next symbol would hit too.
      log.info({ err: error, repo: repoFullName, symbol }, "call site lookup stopped");
      break;
    }
  }

  const sites = selectSites(found, pathsRead(sessions), changedPaths(diff));
  log.info(
    { repo: repoFullName, symbols: symbols.length, found: found.length, kept: sites.length },
    "collected call sites the agent never opened",
  );
  return sites;
}
