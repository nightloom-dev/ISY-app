import type { FastifyBaseLogger } from "fastify";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { Session } from "./generated/prisma/client.js";
import type { LlmProvider } from "./llm.js";
import { readTranscript } from "./storage.js";
import { buildTriageInput, runStage1 } from "./stage1.js";
import type { Stage0Session, TriageResponse } from "./stage1.js";

export type CascadeStage = "heuristics" | "flash" | "pro";

export interface CascadeResult {
  /** The last stage that ran, which is what `Analysis.stage` records (§5.1). */
  stage: CascadeStage;
  outcome: "silent" | "published";
  /** Sessions whose transcript was actually read. */
  sessionIds: string[];
  candidates: number;
  triage?: TriageResponse;
  /** Stage 2 is day 6: for now the cascade only reports that it would run. */
  proceedToDeep: boolean;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  durationMs: number;
}

/** Carries the stage the failure happened in, so the error row is not a guess. */
export class CascadeError extends Error {
  constructor(
    readonly stage: CascadeStage,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "CascadeError";
  }
}

/**
 * A session whose raw transcript is unreadable is dropped rather than failing
 * the pull request: the remaining sessions still carry signal, and retrying
 * cannot bring a lost file back.
 */
async function load(
  sessions: readonly Session[],
  log: FastifyBaseLogger,
): Promise<{ parsed: Stage0Session[]; ids: string[] }> {
  const parsed: Stage0Session[] = [];
  const ids: string[] = [];

  for (const row of sessions) {
    let text: string;
    try {
      text = await readTranscript(row.rawPath);
    } catch (cause) {
      log.error({ err: cause, sessionId: row.id, rawPath: row.rawPath }, "cannot read transcript");
      continue;
    }
    const session = parseLines(text.split("\n"));
    parsed.push({ session, stage0: runStage0(session) });
    ids.push(row.id);
  }

  return { parsed, ids };
}

/**
 * Stages 0 and 1 of §7. Each one can end the analysis in `SILENT`, and the
 * expensive stage never runs on a pull request the cheap ones already cleared.
 */
export async function runCascade(
  sessions: readonly Session[],
  provider: LlmProvider,
  log: FastifyBaseLogger,
): Promise<CascadeResult> {
  const startedAt = Date.now();
  const silent = (stage: CascadeStage, rest: Partial<CascadeResult> = {}): CascadeResult => ({
    stage,
    outcome: "silent",
    sessionIds: [],
    candidates: 0,
    proceedToDeep: false,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    durationMs: Date.now() - startedAt,
    ...rest,
  });

  let parsed: Stage0Session[];
  let ids: string[];
  try {
    ({ parsed, ids } = await load(sessions, log));
  } catch (cause) {
    throw new CascadeError("heuristics", cause);
  }

  const candidates = parsed.reduce((total, { stage0 }) => total + stage0.candidates.length, 0);
  if (candidates === 0) {
    log.info({ sessions: ids.length }, "stage 0 found no candidates, staying silent");
    return silent("heuristics", { sessionIds: ids });
  }

  let triage;
  try {
    triage = await runStage1(buildTriageInput(parsed), provider);
  } catch (cause) {
    throw new CascadeError("flash", cause);
  }

  const usage = {
    sessionIds: ids,
    candidates,
    triage: triage.triage,
    tokensIn: triage.usage.tokensIn,
    tokensOut: triage.usage.tokensOut,
    costUsd: triage.usage.costUsd,
  };

  if (!triage.triage.worth_deep_analysis) {
    log.info({ ...usage, triage: undefined }, "stage 1 declined deep analysis, staying silent");
    return silent("flash", usage);
  }

  // Day 6 runs stage 2 (Pro) on this pull request and decides on publication.
  log.info({ ...usage, triage: undefined }, "stage 1 asked for deep analysis");
  return silent("flash", { ...usage, proceedToDeep: true });
}
