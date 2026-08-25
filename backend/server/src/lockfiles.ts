import { basename } from "node:path";

/**
 * Generated dependency files. They are mechanical, enormous, and never the
 * reason a signal exists: a lock file records what a manifest edit already
 * says. Their bodies are dropped before anything reaches a model, so the
 * budget goes to code.
 */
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
 * The `.lock` suffix carries the ones no list keeps up with (`Cargo.lock`,
 * `Podfile.lock`, whatever ships next year). A source file is never named
 * that way, so the catch-all costs nothing.
 */
export function isLockfile(path: string): boolean {
  const name = basename(path).toLowerCase();
  return LOCKFILES.has(name) || name.endsWith(".lock");
}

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
 * Replaces the body of every lock file in a unified diff with one line. The
 * `diff --git` header stays: `external_dependency` asks whether a dependency
 * survived into the pull request, and the fact that the lock moved answers it —
 * the twelve hundred rewritten integrity hashes underneath do not.
 */
export function stripLockfiles(diff: string): string {
  return diff
    .split(/^(?=diff --git )/m)
    .map((section) => {
      const path = headerPath(section);
      if (!path || !isLockfile(path)) return section;

      const end = section.indexOf("\n");
      const header = end === -1 ? section : section.slice(0, end);
      const { added, removed } = countChanges(section);
      return `${header}\n…[dependency lock file, +${added} −${removed}, body omitted]\n`;
    })
    .join("");
}
