import { detectAbandonedApproach, detectTestModifiedToPass } from "./detectors.js";
import type { Candidate, ParsedSession } from "./types.js";

export const MIN_ASSISTANT_RECORDS = 20;

export type IneligibleReason = "too-short" | "no-file-edits";

export interface Stage0Result {
  sessionId?: string;
  eligible: boolean;
  reason?: IneligibleReason;
  candidates: Candidate[];
}

export function eligibility(session: ParsedSession): IneligibleReason | undefined {
  if (session.meta.assistantRecords < MIN_ASSISTANT_RECORDS) return "too-short";
  if (session.meta.editToolUses === 0) return "no-file-edits";
  return undefined;
}

export function runStage0(session: ParsedSession): Stage0Result {
  const reason = eligibility(session);
  if (reason) {
    return { sessionId: session.sessionId, eligible: false, reason, candidates: [] };
  }

  const candidates = [
    ...detectAbandonedApproach(session),
    ...detectTestModifiedToPass(session),
  ].sort((a, b) => a.recordIndex - b.recordIndex);

  return { sessionId: session.sessionId, eligible: true, candidates };
}

export function runStage0All(sessions: readonly ParsedSession[]): {
  candidates: Candidate[];
  results: Stage0Result[];
  silent: boolean;
} {
  const results = sessions.map(runStage0);
  const candidates = results.flatMap((result) => result.candidates);
  return { results, candidates, silent: candidates.length === 0 };
}
