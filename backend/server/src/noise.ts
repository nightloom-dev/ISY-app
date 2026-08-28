import { basename, extname } from "node:path";

/**
 * Files whose contents are never the reason a signal exists.
 *
 * A lock file records what a manifest edit already says, a PNG carries no
 * reviewable decision, and a minified bundle is the output of code that is
 * itself in the diff. All three cost the same budget as source. Their bodies
 * are dropped before anything reaches a model, so the budget goes to code —
 * the paths stay, because *that* a file changed is often the point.
 */
export type Omission = "lockfile" | "asset" | "generated";

const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "go.sum",
  "poetry.lock",
  "uv.lock",
  "pipfile.lock",
  "composer.lock",
  "gemfile.lock",
  "gradle.lockfile",
  "packages.lock.json",
  "pubspec.lock",
  "mix.lock",
  "flake.lock",
  "cabal.project.freeze",
]);

/**
 * Images, media, fonts, archives and build output. Binary in the sense that
 * matters here: nothing a reviewer reads line by line. SVG is text and is on
 * the list anyway — a traced icon is a wall of path data, not a decision.
 */
const ASSET_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "bmp", "webp", "avif", "ico", "icns", "tif", "tiff", "svg",
  "pdf", "psd", "ai", "sketch", "fig", "eps",
  "mp4", "mov", "avi", "webm", "mkv", "mp3", "wav", "ogg", "flac", "m4a",
  "woff", "woff2", "ttf", "otf", "eot",
  "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "tar", "jar", "war",
  "wasm", "so", "dylib", "dll", "exe", "bin", "pyc", "pyo", "class", "node",
  "db", "sqlite", "sqlite3", "pack", "idx", "pdb",
]);

/** Directories nobody hand-edits. A change inside them came from a tool. */
const GENERATED_DIRS = [
  "node_modules",
  "vendor",
  "__snapshots__",
  "__pycache__",
  ".next",
  "coverage",
  "dist",
  "build",
];

/** Names a generator wrote: bundles, source maps, snapshots, protobuf output. */
const GENERATED_NAMES =
  /(\.min\.(js|css)|\.map|\.snap|\.pb\.(go|cc|h)|_pb2(_grpc)?\.py|\.generated\.[a-z]+|\.g\.dart|\.freezed\.dart)$/;

/**
 * The `.lock` suffix carries the ones no list keeps up with (`Cargo.lock`,
 * `Podfile.lock`, whatever ships next year). A source file is never named
 * that way, so the catch-all costs nothing.
 */
export function isLockfile(path: string): boolean {
  const name = basename(path).toLowerCase();
  return LOCKFILES.has(name) || name.endsWith(".lock");
}

/**
 * Why this path's body should not reach a model, or nothing when it is code.
 *
 * ponytail: extension and directory names, no content sniffing — a `.txt`
 * holding a megabyte of base64 still gets through. Sniff the bytes the day one
 * actually costs a report.
 */
export function omitReason(path: string): Omission | undefined {
  if (isLockfile(path)) return "lockfile";

  const lower = path.toLowerCase();
  if (ASSET_EXTENSIONS.has(extname(lower).slice(1))) return "asset";

  const name = basename(lower);
  if (GENERATED_NAMES.test(name)) return "generated";
  // Split on both separators: a transcript records Windows paths as they came.
  if (lower.split(/[/\\]/).slice(0, -1).some((part) => GENERATED_DIRS.includes(part))) {
    return "generated";
  }

  return undefined;
}

const OMISSION_LABELS: Record<Omission, string> = {
  lockfile: "dependency lock file",
  asset: "binary or media file",
  generated: "generated file",
};

/** The destination path of a `diff --git` header, which is the name after the change. */
function headerPath(section: string): string | undefined {
  const match = /^diff --git a\/(?:.+?) b\/(.+)$/m.exec(section);
  return match?.[1];
}

function countChanges(section: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of section.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added += 1;
    else if (line.startsWith("-") && !line.startsWith("---")) removed += 1;
  }
  return { added, removed };
}

/**
 * A unified diff with every noise file's body replaced by one line, and those
 * files moved to the end.
 *
 * The `diff --git` header stays: `external_dependency` asks whether a
 * dependency survived into the pull request, and the fact that the lock moved
 * answers it — the twelve hundred rewritten integrity hashes underneath do not.
 * The reordering is what makes the truncation that follows safe: GitHub returns
 * the diff in path order, so an `assets/` directory near the top of the
 * alphabet would otherwise push `src/` past the character budget.
 */
export function prepareDiff(diff: string): string {
  const sections = diff.split(/^(?=diff --git )/m);
  const code: string[] = [];
  const noise: string[] = [];

  for (const section of sections) {
    const path = headerPath(section);
    const reason = path ? omitReason(path) : undefined;
    if (!path || !reason) {
      code.push(section);
      continue;
    }

    const end = section.indexOf("\n");
    const header = end === -1 ? section : section.slice(0, end);
    const { added, removed } = countChanges(section);
    noise.push(`${header}\n…[${OMISSION_LABELS[reason]}, +${added} −${removed}, body omitted]\n`);
  }

  return [...code, ...noise].join("");
}
