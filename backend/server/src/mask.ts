import { maskDeep, maskPath, maskPaths, resolveRoots, rootOf } from "isy/mask-paths";
import type { PreparedRoots } from "isy/mask-paths";
import type { Signal } from "./stage2.js";

/**
 * Path masking as the server needs it (§11).
 *
 * The client masks on the way out (`isy/mask-paths`), so a transcript uploaded
 * by a current client arrives clean and everything here is a no-op — masking is
 * idempotent by construction. This exists for the two cases the client cannot
 * cover:
 *
 * - transcripts uploaded before masking shipped are still on disk, and every
 *   push re-renders a comment and a report page from them;
 * - `signal.files` is written by the model, not copied from the transcript, so
 *   it can carry a path no redaction ever saw.
 *
 * The client updates when the developer chooses to (`update.ts` prints a line
 * and installs nothing), so "the client handles it" is not a date we can name.
 */

/**
 * A stored transcript with every path masked, line by line.
 *
 * The working directory is learned the same way the client learns it — off the
 * first record that names one — so a file lands on the same repository-relative
 * path here as it would have on the developer's machine.
 *
 * Masking the JSON text would be wrong rather than merely crude: a Windows path
 * is escaped as `C:\\Users\\…` in JSON, and a matcher reading that sees a UNC
 * host where there is none. So each line is parsed and its values walked.
 */
export function maskTranscript(raw: string): string {
  let roots: PreparedRoots = {};
  const out: string[] = [];

  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      out.push(line);
      continue;
    }

    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      // Not a record we can walk, but still a line that may name a path.
      out.push(maskPaths(trimmed, roots));
      continue;
    }

    if (!roots.cwd) {
      const cwd = rootOf(record);
      if (cwd) roots = resolveRoots({ cwd });
    }

    out.push(JSON.stringify(maskDeep(record, roots)));
  }

  return out.join("\n");
}

/**
 * Any path inside a string the model wrote — a file, a title, a sentence. No
 * roots: the server never knew the developer's machine, so what is left to
 * recognise is the shape of a home directory.
 *
 * Takes anything because it is handed values off a JSON column: a signal stored
 * by an older build may be missing a field this one expects, and masking is the
 * wrong place to discover that.
 */
export function maskText<T>(value: T): T {
  return (typeof value === "string" ? maskPaths(value, {}) : value) as T;
}

/**
 * The paths on a signal, masked. Runs where signals are read — `cascade.ts` on
 * the way into the database, `dashboard.ts:signalsOf` and `report.ts` on the
 * way back out — so the database, the pull request comment, the report page and
 * `isy notes` all read the same path, and an analysis written before this
 * existed is cleaned on the push that republishes it.
 */
export function maskSignal(signal: Signal): Signal {
  const files = Array.isArray(signal.files) ? signal.files : [];
  const steps = signal.evidence?.steps;

  return {
    ...signal,
    // A file is a path outright, not prose that may hold one: read as prose it
    // would end at the first space, and a name can have one in it.
    files: files.map((file) => (typeof file === "string" ? maskPath(file, {}) : file)),
    // The model writes these too, and a note that reads "the fix in
    // /home/alice/work/isy/src/a.ts never ran" leaks the same name as `files`.
    title: maskText(signal.title),
    body: maskText(signal.body),
    ...(signal.evidence && Array.isArray(steps)
      ? {
          evidence: {
            ...signal.evidence,
            // A step's detail is a command line or a path, copied off the tool
            // call. Masked at the source now, but an analysis stored before
            // that still gets its trail printed on every later push.
            steps: steps.map((step) => ({ ...step, detail: maskText(step.detail) })),
          },
        }
      : {}),
  };
}

export function maskSignals(signals: readonly Signal[]): Signal[] {
  return signals.map(maskSignal);
}
