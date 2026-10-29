import { maskPath, maskPaths } from "isy/mask-paths";
import { BUILTIN_RULES, applyRules, redactLines } from "isy/redact";
import type { Signal } from "./stage2.js";

/**
 * Redaction as the server needs it.
 *
 * The client redacts on the way out (`isy/redact`), so a transcript uploaded
 * by a current client arrives clean and everything here is a no-op — redaction
 * is idempotent by construction. This exists for the two cases the client
 * cannot cover:
 *
 * - transcripts uploaded by an older client, before a path or a secret was
 *   caught, are still on disk, and every push re-renders a comment and a
 *   report page from them;
 * - `signal.files` is written by the model, not copied from the transcript, so
 *   it can carry a path no redaction ever saw.
 *
 * The client updates when the developer chooses to (`update.ts` prints a line
 * and installs nothing), so "the client handles it" is not a date we can name.
 */

/**
 * A stored transcript as the current client would have uploaded it: paths
 * masked, secrets cut, request records and harness fields stripped. `home` is
 * empty because the home of the machine running this is the server's, not the
 * developer's: the roots come from the first record that names a directory,
 * the way the client learns them.
 */
export function maskTranscript(raw: string): string {
  return redactLines(raw.split("\n"), { home: "" }).lines.join("\n");
}

/**
 * Any path or secret inside a string the model wrote — a file, a title, a
 * sentence; a step's detail is copied off a tool call and can hold a token. No
 * roots: the server never knew the developer's machine, so what is left to
 * recognise is the shape of a home directory.
 *
 * Takes anything because it is handed values off a JSON column: a signal stored
 * by an older build may be missing a field this one expects, and masking is the
 * wrong place to discover that.
 */
export function maskText<T>(value: T): T {
  return (typeof value === "string" ? applyRules(maskPaths(value, {}), BUILTIN_RULES) : value) as T;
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
