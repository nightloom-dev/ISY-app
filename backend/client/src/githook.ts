import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const GIT_TIMEOUT_MS = 5000;
const SHEBANG = "#!/bin/sh";
const BEGIN = "# isy:begin — managed by isy, do not edit inside this block";
const END = "# isy:end";

/**
 * `|| true` is not about git — git ignores what post-commit returns, the commit
 * already happened. It is about the user's own script: a hook running under
 * `set -e` must not abort at our line.
 */
export const COMMIT_COMMAND = "npx isy commit --hook || true";

export type GitHookOutcome =
  | "installed"
  | "already-present"
  | "removed"
  | "absent"
  | "not-a-repository";

function block(): string {
  return `${BEGIN}\n${COMMIT_COMMAND}\n${END}`;
}

/**
 * Where git will actually look for hooks in this repository. `--git-path`
 * honours `core.hooksPath`, so a repo driven by husky or lefthook gets the
 * block in the directory those tools own rather than in a `.git/hooks` git
 * never reads.
 */
export async function gitHooksDir(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["rev-parse", "--git-path", "hooks"], {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
    });
    const path = stdout.trim();
    if (path.length === 0) return undefined;
    return isAbsolute(path) ? path : resolve(cwd, path);
  } catch {
    return undefined;
  }
}

export async function postCommitPath(cwd: string): Promise<string | undefined> {
  const dir = await gitHooksDir(cwd);
  return dir === undefined ? undefined : resolve(dir, "post-commit");
}

async function readHook(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

/** The managed block as it currently stands in this file, if it is there at all. */
function existingBlock(contents: string): string | undefined {
  const start = contents.indexOf(BEGIN);
  if (start < 0) return undefined;
  const stop = contents.indexOf(END, start);
  return stop < 0 ? undefined : contents.slice(start, stop + END.length);
}

export async function gitHookInstalled(cwd: string): Promise<boolean> {
  const path = await postCommitPath(cwd);
  if (!path) return false;
  const contents = await readHook(path);
  return contents !== undefined && existingBlock(contents) === block();
}

/**
 * Adds the block to this repository's post-commit hook, creating the file when
 * there is none and appending to the user's own script when there is. An older
 * block is replaced in place rather than stacked.
 */
export async function installGitHook(cwd: string): Promise<GitHookOutcome> {
  const path = await postCommitPath(cwd);
  if (!path) return "not-a-repository";

  const contents = await readHook(path);
  const desired = block();

  if (contents === undefined) {
    await writeFile(path, `${SHEBANG}\n${desired}\n`, "utf8");
    await chmod(path, 0o755);
    return "installed";
  }

  const existing = existingBlock(contents);
  if (existing === desired) {
    // A hook git will not execute is not installed, whatever the file says.
    await chmod(path, 0o755);
    return "already-present";
  }

  const next =
    existing === undefined
      ? `${contents}${contents.endsWith("\n") ? "" : "\n"}\n${desired}\n`
      : contents.replace(existing, desired);

  await writeFile(path, next, "utf8");
  await chmod(path, 0o755);
  return "installed";
}

/**
 * The hooks directory and the git directory, both absolute and both resolved by
 * git, so a worktree or a symlinked checkout compares like for like.
 */
async function hookLocation(cwd: string): Promise<{ hooks: string; gitDir: string } | undefined> {
  try {
    const { stdout } = await run(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-path", "hooks", "--git-common-dir"],
      { cwd, timeout: GIT_TIMEOUT_MS, windowsHide: true },
    );
    const [hooks, gitDir] = stdout.split("\n").map((line) => line.trim());
    return hooks && gitDir ? { hooks, gitDir } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the SessionEnd hook runs in every repository a session happened in, so
 * `isy init` is once per machine rather than once per repository. It writes
 * only where nobody else will see it: a hooks directory inside the git
 * directory. One that core.hooksPath points elsewhere — `.husky`, a team's
 * `githooks/` — is usually committed, and writing there would hand the hook to
 * every teammate. That one is left to `isy init`, run on purpose.
 */
export async function autoInstallGitHook(cwd: string): Promise<GitHookOutcome | "shared-hooks"> {
  const location = await hookLocation(cwd);
  if (!location) return "not-a-repository";
  if (await gitHookInstalled(cwd)) return "already-present";

  const inside = relative(location.gitDir, location.hooks);
  if (inside.startsWith("..") || isAbsolute(inside)) return "shared-hooks";

  // A repository created without templates has no hooks directory at all.
  await mkdir(location.hooks, { recursive: true });
  return installGitHook(cwd);
}

/**
 * Strips the block. A file that held nothing but our block is deleted rather
 * than left as an empty script, so uninstalling puts the repo back as it was.
 */
export async function removeGitHook(cwd: string): Promise<GitHookOutcome> {
  const path = await postCommitPath(cwd);
  if (!path) return "not-a-repository";

  const contents = await readHook(path);
  if (contents === undefined) return "absent";

  const existing = existingBlock(contents);
  if (existing === undefined) return "absent";

  const stripped = contents.replace(existing, "").replace(/\n{3,}/g, "\n\n");

  if (stripped.replace(SHEBANG, "").trim().length === 0) {
    await rm(path, { force: true });
    return "removed";
  }

  await writeFile(path, stripped.endsWith("\n") ? stripped : `${stripped}\n`, "utf8");
  return "removed";
}
