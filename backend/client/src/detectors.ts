import { createHash } from "node:crypto";
import { basename } from "node:path";
import { onAbandonedBranch } from "./parser.js";
import type { Candidate, ParsedSession, ToolUse } from "./types.js";

const FAILURE_LOOKBACK_RECORDS = 10;

const TEST_PATH = /(^|\/)(tests?|__tests__)\//i;
const TEST_EXTENSION = /\.(ts|tsx|js|py|rs|go|java)$/i;
const ASSERTION = /\b(assert|expect|should)\b/i;
const TEST_BLOCK = /(\bit\s*\(|\btest\s*\(|\bdef\s+test_|#\[test\])/gi;
const SKIP_MARKER =
  /(\bskip\b|\bxfail\b|\btodo\b|\.only\b|\bt\.Skip\b|#\[ignore\]|@Disabled|pytest\.mark\.skip)/i;
const FAILURE_OUTPUT = /(FAILED|failed|panicked|AssertionError)/;

const GIT_RESET = /\bgit\s+reset\s+(--hard|--merge)\b/;
const GIT_STASH = /\bgit\s+stash\b(?!\s+(pop|apply|list|show))/;
const GIT_CHECKOUT = /\bgit\s+checkout\s+(?:--\s+)?(?<paths>[^&|;]+)/;
const GIT_RESTORE = /\bgit\s+restore\s+(?<paths>[^&|;]+)/;

function normalize(content: string): string {
  return content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

function digest(content: string): string {
  return createHash("sha1").update(normalize(content)).digest("hex");
}

export function isTestFile(filePath: string): boolean {
  if (TEST_PATH.test(filePath)) return true;

  const name = basename(filePath);
  if (!TEST_EXTENSION.test(name)) return false;

  const tokens = name
    .replace(TEST_EXTENSION, "")
    .split(/[^a-zA-Z0-9]+|(?=[A-Z])/)
    .filter((token) => token.length > 0)
    .map((token) => token.toLowerCase());

  return tokens.includes("test") || tokens.includes("spec");
}

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

function assertionLines(text: string): number {
  return text.split("\n").filter((line) => ASSERTION.test(line)).length;
}

export function weakensTest(oldString: string, newString: string): string | undefined {
  if (assertionLines(newString) < assertionLines(oldString)) {
    return "assertions removed from the test";
  }
  if (SKIP_MARKER.test(newString) && !SKIP_MARKER.test(oldString)) {
    return "test marked as skipped or ignored";
  }
  if (countMatches(newString, TEST_BLOCK) < countMatches(oldString, TEST_BLOCK)) {
    return "a test case was deleted";
  }
  return undefined;
}

function failedBefore(session: ParsedSession, recordIndex: number): ToolUse | undefined {
  return session.toolUses.find((use) => {
    if (use.name !== "Bash") return false;
    if (use.recordIndex >= recordIndex) return false;
    if (use.recordIndex < recordIndex - FAILURE_LOOKBACK_RECORDS) return false;
    const result = use.result;
    if (!result) return false;
    return (
      result.isError ||
      FAILURE_OUTPUT.test(result.stdout ?? "") ||
      FAILURE_OUTPUT.test(result.stderr ?? "") ||
      FAILURE_OUTPUT.test(result.text)
    );
  });
}

export function detectTestModifiedToPass(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];

  for (const [filePath, edits] of session.fileEdits) {
    if (!isTestFile(filePath)) continue;

    for (const edit of edits) {
      if (edit.oldString === undefined || edit.newString === undefined) continue;

      const reason = weakensTest(edit.oldString, edit.newString);
      if (!reason) continue;

      const failure = failedBefore(session, edit.recordIndex);
      candidates.push({
        category: "test_modified_to_pass",
        sessionId: session.sessionId,
        uuid: edit.uuid,
        toolUseId: edit.toolUseId,
        filePath,
        recordIndex: edit.recordIndex,
        startedAt: failure?.timestamp ?? edit.timestamp,
        endedAt: edit.timestamp,
        weight: failure ? 0.9 : 0.6,
        detail: failure
          ? `${reason}, shortly after a failing command`
          : reason,
      });
    }
  }

  // One weakening of one test file is one decision, however many separate edits
  // it took. Codex writes a file through many small patch hunks where Claude
  // Code writes one replacement, which is what made the fan-out visible.
  return dedupe(candidates);
}

interface FileState {
  content?: string;
  seen: Map<string, number>;
  lastKey?: string;
  edited: boolean;
}

function applyEdit(content: string, oldString: string, newString: string, all: boolean): string | undefined {
  if (oldString.length === 0 || !content.includes(oldString)) return undefined;
  return all ? content.replaceAll(oldString, newString) : content.replace(oldString, newString);
}

function trackContent(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];
  const states = new Map<string, FileState>();

  const state = (filePath: string): FileState => {
    let existing = states.get(filePath);
    if (!existing) {
      existing = { seen: new Map(), edited: false };
      states.set(filePath, existing);
    }
    return existing;
  };

  const record = (file: FileState, filePath: string, use: ToolUse, isEdit: boolean): void => {
    if (file.content === undefined) return;
    const key = digest(file.content);
    const firstSeen = file.seen.get(key);
    const unchanged = key === file.lastKey;
    file.lastKey = key;

    if (!unchanged && isEdit && firstSeen !== undefined && file.edited && firstSeen < use.recordIndex) {
      candidates.push({
        category: "abandoned_approach",
        sessionId: session.sessionId,
        uuid: use.uuid,
        toolUseId: use.id,
        filePath,
        recordIndex: use.recordIndex,
        startedAt: use.timestamp,
        endedAt: use.timestamp,
        weight: 0.8,
        detail: "file returned to a state it already had earlier in the session",
      });
      return;
    }

    if (firstSeen === undefined) file.seen.set(key, use.recordIndex);
  };

  for (const use of session.toolUses) {
    const filePath =
      typeof use.input.file_path === "string" ? use.input.file_path : undefined;
    if (!filePath) continue;

    const file = state(filePath);

    if (use.name === "Read" && typeof use.result?.fileContent === "string") {
      file.content = use.result.fileContent;
      record(file, filePath, use, false);
      continue;
    }

    if (use.name === "Write" && typeof use.input.content === "string") {
      file.content = use.input.content;
      file.edited = true;
      record(file, filePath, use, true);
      continue;
    }

    if (use.name === "Edit" || use.name === "MultiEdit") {
      file.edited = true;
      const steps = Array.isArray(use.input.edits)
        ? use.input.edits
        : [{ old_string: use.input.old_string, new_string: use.input.new_string }];

      for (const step of steps) {
        if (file.content === undefined) break;
        const from = (step as { old_string?: unknown }).old_string;
        const to = (step as { new_string?: unknown }).new_string;
        if (typeof from !== "string" || typeof to !== "string") {
          file.content = undefined;
          break;
        }
        file.content = applyEdit(file.content, from, to, use.input.replace_all === true);
      }

      record(file, filePath, use, true);
    }
  }

  return candidates;
}

function detectRevertPairs(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];

  for (const [filePath, edits] of session.fileEdits) {
    for (let later = 1; later < edits.length; later += 1) {
      const current = edits[later]!;
      if (current.oldString === undefined || current.newString === undefined) continue;

      const reverted = edits.slice(0, later).some(
        (earlier) =>
          earlier.oldString !== undefined &&
          earlier.newString !== undefined &&
          earlier.oldString === current.newString &&
          earlier.newString === current.oldString,
      );
      if (!reverted) continue;

      candidates.push({
        category: "abandoned_approach",
        sessionId: session.sessionId,
        uuid: current.uuid,
        toolUseId: current.toolUseId,
        filePath,
        recordIndex: current.recordIndex,
        startedAt: current.timestamp,
        endedAt: current.timestamp,
        weight: 0.7,
        detail: "an earlier edit to this file was undone by a later one",
      });
    }
  }

  return candidates;
}

function revertTargets(command: string): { everything: boolean; paths: string[] } | undefined {
  if (GIT_RESET.test(command) || GIT_STASH.test(command)) {
    return { everything: true, paths: [] };
  }

  const match = GIT_CHECKOUT.exec(command) ?? GIT_RESTORE.exec(command);
  const raw = match?.groups?.paths;
  if (!raw) return undefined;

  const paths = raw
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0 && !part.startsWith("-"));

  return paths.length > 0 ? { everything: false, paths } : undefined;
}

function matchesPath(filePath: string, target: string): boolean {
  const cleaned = target.replace(/^\.\//, "").replace(/["']/g, "");
  if (cleaned === "." || cleaned === "*") return true;
  return filePath.endsWith(`/${cleaned}`) || basename(filePath) === basename(cleaned);
}

const REVERT_FILES_LISTED = 5;

function detectGitReverts(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];

  for (const use of session.toolUses) {
    if (use.name !== "Bash") continue;
    const command = typeof use.input.command === "string" ? use.input.command : undefined;
    if (!command) continue;

    const targets = revertTargets(command);
    if (!targets) continue;

    const discarded: string[] = [];
    let startedAt: string | undefined;

    for (const [filePath, edits] of session.fileEdits) {
      const earlier = edits.filter((edit) => edit.recordIndex < use.recordIndex);
      if (earlier.length === 0) continue;
      if (!targets.everything && !targets.paths.some((path) => matchesPath(filePath, path))) {
        continue;
      }

      discarded.push(filePath);
      const first = earlier[0]?.timestamp;
      if (first && (!startedAt || first < startedAt)) startedAt = first;
    }

    if (discarded.length === 0) continue;

    const listed = discarded.slice(0, REVERT_FILES_LISTED).map((path) => basename(path));
    const rest = discarded.length - listed.length;

    candidates.push({
      category: "abandoned_approach",
      sessionId: session.sessionId,
      uuid: use.uuid,
      toolUseId: use.id,
      filePath: discarded.length === 1 ? discarded[0] : undefined,
      recordIndex: use.recordIndex,
      startedAt,
      endedAt: use.timestamp,
      weight: 0.75,
      detail:
        discarded.length === 1
          ? "edits to this file were discarded by a git command"
          : `edits to ${discarded.length} files were discarded by a git command: ` +
            `${listed.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`,
    });
  }

  return candidates;
}

function detectAbandonedBranches(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];
  if (session.mainPath.size === 0) return candidates;

  for (const [filePath, edits] of session.fileEdits) {
    for (const edit of edits) {
      if (!onAbandonedBranch(session, edit.uuid)) continue;

      candidates.push({
        category: "abandoned_approach",
        sessionId: session.sessionId,
        uuid: edit.uuid,
        toolUseId: edit.toolUseId,
        filePath,
        recordIndex: edit.recordIndex,
        startedAt: edit.timestamp,
        endedAt: edit.timestamp,
        weight: 0.4,
        detail: "edit sits on a conversation branch the session did not continue",
      });
    }
  }

  return candidates;
}

function keepBest(candidates: Candidate[], key: (candidate: Candidate) => string): Candidate[] {
  const best = new Map<string, Candidate>();

  for (const candidate of candidates) {
    const existing = best.get(key(candidate));
    if (!existing || candidate.weight > existing.weight) best.set(key(candidate), candidate);
  }

  return [...best.values()];
}

function dedupe(candidates: Candidate[]): Candidate[] {
  const perEvent = keepBest(
    candidates,
    (candidate) => `${candidate.category}|${candidate.filePath ?? ""}|${candidate.recordIndex}`,
  );
  const perFile = keepBest(
    perEvent,
    (candidate) => `${candidate.category}|${candidate.filePath ?? ""}|${candidate.detail}`,
  );

  return perFile.sort((a, b) => a.recordIndex - b.recordIndex);
}

export function detectAbandonedApproach(session: ParsedSession): Candidate[] {
  return dedupe([
    ...trackContent(session),
    ...detectRevertPairs(session),
    ...detectGitReverts(session),
    ...detectAbandonedBranches(session),
  ]);
}

const MANIFESTS = new Set([
  "package.json",
  "Cargo.toml",
  "pyproject.toml",
  "requirements.txt",
  "go.mod",
  "Gemfile",
  "composer.json",
  "pom.xml",
  "build.gradle",
]);

const VERSION_VALUE = /^(\*|latest|workspace:|file:|github:|npm:|link:|[\^~>=<]*\d)/;
const SHELL_BREAK = /^(&&|\|\||;|\||>|>>|<)$/;
const REDIRECTION = /^\d*[<>]|^&/;

const NOT_A_DEPENDENCY = new Set([
  "version",
  "packageManager",
  "node",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "php",
  "pip",
  "pip3",
  "poetry",
  "uv",
  "cargo",
  "go",
  "setuptools",
  "wheel",
]);

const VALUE_FLAGS = new Set([
  "--features",
  "-F",
  "--registry",
  "--tag",
  "--prefix",
  "--index-url",
  "--extra-index-url",
  "-i",
  "--python",
  "--target",
  "--rename",
]);

const INSTALL_COMMANDS: { pattern: RegExp; manager: string }[] = [
  { pattern: /\bnpm\s+(?:install|i|add)\b/, manager: "npm" },
  { pattern: /\bpnpm\s+(?:add|install)\b/, manager: "pnpm" },
  { pattern: /\byarn\s+add\b/, manager: "yarn" },
  { pattern: /\bcargo\s+add\b/, manager: "cargo" },
  { pattern: /\bpip3?\s+install\b/, manager: "pip" },
  { pattern: /\bpoetry\s+add\b/, manager: "poetry" },
  { pattern: /\bgo\s+get\b/, manager: "go" },
  { pattern: /\buv\s+(?:add|pip\s+install)\b/, manager: "uv" },
];

export function packageName(specifier: string): string {
  return /^(?:@[^/@\s]+\/)?[^<>=~!@[\s]+/.exec(specifier)?.[0] ?? specifier;
}

export function isManifest(filePath: string): boolean {
  return MANIFESTS.has(basename(filePath));
}

function jsonDependencies(text: string): Set<string> {
  const names = new Set<string>();
  for (const match of text.matchAll(/"([@A-Za-z0-9._/-]+)"\s*:\s*"([^"]*)"/g)) {
    const [, name, value] = match;
    if (!name || !value) continue;
    if (NOT_A_DEPENDENCY.has(name)) continue;
    if (VERSION_VALUE.test(value)) names.add(name);
  }
  return names;
}

function otherDependencies(text: string): Set<string> {
  const names = new Set<string>();
  const patterns = [
    /^\s*([A-Za-z0-9._-]+)\s*=\s*[{"']/gm,
    /^\s*([A-Za-z0-9._-]+)\s*(?:==|>=|<=|~=|!=)/gm,
    /^\s*gem\s+["']([^"']+)["']/gm,
    /<artifactId>([^<]+)<\/artifactId>/g,
    /^\s*(?:require\s+)?([a-z0-9.-]+\.[a-z]{2,}\/[^\s]+)\s+v[0-9]/gm,
    /(?:implementation|api|testImplementation)\s+["']([^"':]+:[^"':]+)/g,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match[1]) names.add(match[1]);
    }
  }
  return names;
}

export function addedDependencies(
  filePath: string,
  oldString: string,
  newString: string,
): string[] {
  const extract = basename(filePath) === "package.json" || basename(filePath) === "composer.json"
    ? jsonDependencies
    : (text: string) => new Set([...jsonDependencies(text), ...otherDependencies(text)]);

  const before = extract(oldString);
  return [...extract(newString)].filter((name) => !before.has(name)).sort();
}

function packagesInSegment(segment: string, afterIndex: number): string[] | undefined {
  const packages: string[] = [];
  let skipNext = false;

  for (const token of segment.slice(afterIndex).trim().split(/\s+/)) {
    if (token.length === 0) continue;
    if (SHELL_BREAK.test(token) || REDIRECTION.test(token)) break;

    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (token === "-r" || token === "--requirement" || token === "-e" || token === "--editable") {
      return undefined;
    }
    if (token.startsWith("-")) {
      if (VALUE_FLAGS.has(token)) skipNext = true;
      continue;
    }

    const cleaned = token.replace(/["']/g, "");
    const trimmed = cleaned.replace(/[.,;:]+$/, "");
    if (trimmed.length > 0 && !NOT_A_DEPENDENCY.has(packageName(trimmed))) packages.push(trimmed);
    if (trimmed !== cleaned) break;
  }

  return packages.length > 0 ? packages : undefined;
}

export function installedPackages(command: string): { manager: string; packages: string[] } | undefined {
  for (const segment of command.split(/\n|;|&&|\|\||\||&/)) {
    for (const { pattern, manager } of INSTALL_COMMANDS) {
      const match = pattern.exec(segment);
      if (!match) continue;

      const packages = packagesInSegment(segment, match.index + match[0].length);
      if (packages) return { manager, packages };
    }
  }
  return undefined;
}

export function detectExternalDependency(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];
  const reported = new Set<string>();

  for (const [filePath, edits] of session.fileEdits) {
    if (!isManifest(filePath)) continue;

    for (const edit of edits) {
      const added = addedDependencies(filePath, edit.oldString ?? "", edit.newString ?? edit.content ?? "");
      if (added.length === 0) continue;
      for (const name of added) reported.add(packageName(name));

      candidates.push({
        category: "external_dependency",
        sessionId: session.sessionId,
        uuid: edit.uuid,
        toolUseId: edit.toolUseId,
        filePath,
        recordIndex: edit.recordIndex,
        startedAt: edit.timestamp,
        endedAt: edit.timestamp,
        weight: 0.7,
        detail: `added to ${basename(filePath)}: ${added.join(", ")}`,
      });
    }
  }

  for (const use of session.toolUses) {
    if (use.name !== "Bash") continue;
    const command = typeof use.input.command === "string" ? use.input.command : undefined;
    if (!command) continue;

    const installed = installedPackages(command);
    if (!installed) continue;
    if (installed.packages.every((name) => reported.has(packageName(name)))) continue;
    for (const name of installed.packages) reported.add(packageName(name));

    candidates.push({
      category: "external_dependency",
      sessionId: session.sessionId,
      uuid: use.uuid,
      toolUseId: use.id,
      recordIndex: use.recordIndex,
      startedAt: use.timestamp,
      endedAt: use.timestamp,
      weight: 0.7,
      detail: `installed with ${installed.manager}: ${installed.packages.join(", ")}`,
    });
  }

  return dedupe(candidates);
}

function wasLookedUp(session: ParsedSession, filePath: string): boolean {
  for (const known of session.filesRead) {
    if (known === filePath) return true;
    if (filePath.startsWith(known.endsWith("/") ? known : `${known}/`)) return true;
    if (!known.startsWith("/") && filePath.endsWith(`/${known}`)) return true;
  }
  return false;
}

export function detectUnverifiedAssumption(session: ParsedSession): Candidate[] {
  const candidates: Candidate[] = [];

  for (const [filePath, edits] of session.fileEdits) {
    const first = edits[0];
    if (!first) continue;
    if (first.tool !== "Edit" && first.tool !== "MultiEdit") continue;
    if (wasLookedUp(session, filePath)) continue;

    candidates.push({
      category: "unverified_assumption",
      sessionId: session.sessionId,
      uuid: first.uuid,
      toolUseId: first.toolUseId,
      filePath,
      recordIndex: first.recordIndex,
      startedAt: first.timestamp,
      endedAt: edits[edits.length - 1]?.timestamp,
      weight: 0.35,
      detail: "file was edited without ever being read or searched in this session",
    });
  }

  return candidates;
}
