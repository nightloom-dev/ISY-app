import type { Severity, Signal } from "./stage2.js";

/**
 * The publication decision belongs to code, not to the model (§7.6). Defaults
 * lean towards silence: a lone low-severity signal never earns a comment.
 */
export interface Thresholds {
  publishConfidence: number;
  displayConfidence: number;
  maxSignals: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  publishConfidence: 0.7,
  displayConfidence: 0.5,
  maxSignals: 8,
};

const RANK: Record<Severity, number> = { low: 1, medium: 2, high: 3 };
const LOWER: Record<Severity, Severity> = { high: "medium", medium: "low", low: "low" };

/** Categories whose whole point is that the change did not reach the diff (§7.4). */
export const SURVIVAL_EXEMPT: ReadonlySet<string> = new Set([
  "abandoned_approach",
  "known_gap",
  // A command that destroyed something and a correction that was never applied
  // both describe an absence. Downgrading them for being absent is circular.
  "destructive_command",
  "user_correction_ignored",
]);

/** Escaped, never a raw byte: a NUL in the source makes git treat the file as binary. */
const KEY_SEP = "\x00";

export interface GateResult {
  publish: boolean;
  /** Signals that go into the report, ordered and capped. */
  display: Signal[];
  /** Signals left after cleanup, before the display threshold. */
  kept: Signal[];
}

/**
 * A signal whose edit did not survive into the diff matters less — unless the
 * category is about work that was dropped on purpose (§7.4 rule 4).
 */
function downgrade(signal: Signal): Signal {
  if (signal.survivedToDiff || SURVIVAL_EXEMPT.has(signal.category)) return signal;
  return { ...signal, severity: LOWER[signal.severity] };
}

/**
 * ponytail: near-duplicate titles are compared by a normalised 40-character
 * prefix. Cheap and good enough for two sessions describing the same edit;
 * revisit only if the corpus shows it merging unrelated signals (§13).
 */
export function dedupeKey(signal: Signal): string {
  const title = signal.title.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 40);
  return [signal.category, signal.files[0] ?? "", title].join(KEY_SEP);
}

function byImportance(a: Signal, b: Signal): number {
  if (RANK[a.severity] !== RANK[b.severity]) return RANK[b.severity] - RANK[a.severity];
  return b.confidence - a.confidence;
}

/** Duplicates across the sessions of one PR collapse into the strongest copy (§14). */
export function dedupe(signals: readonly Signal[]): Signal[] {
  const best = new Map<string, Signal>();

  for (const signal of signals) {
    const key = dedupeKey(signal);
    const current = best.get(key);
    if (!current || byImportance(signal, current) < 0) best.set(key, signal);
  }

  return [...best.values()];
}

function publishable(signal: Signal, thresholds: Thresholds): boolean {
  if (signal.confidence < thresholds.publishConfidence) return false;
  return signal.severity === "high" || (signal.severity === "medium" && signal.anchor !== null);
}

/**
 * Turns the raw stage 2 output into a publication decision and the list that
 * goes into the comment (§7.6). Thresholds are an argument, not a config read:
 * `.isy.yml` fills them in later without touching this function (§10).
 */
export function applyGate(
  signals: readonly Signal[],
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): GateResult {
  // §7.5: only known_gap may come without an anchor. Anything else is unproven.
  const anchored = signals.filter(
    (signal) => signal.anchor !== null || signal.category === "known_gap",
  );

  const kept = dedupe(anchored.map(downgrade)).sort(byImportance);

  return {
    publish: kept.some((signal) => publishable(signal, thresholds)),
    display: kept
      .filter((signal) => signal.confidence >= thresholds.displayConfidence)
      .slice(0, thresholds.maxSignals),
    kept,
  };
}
