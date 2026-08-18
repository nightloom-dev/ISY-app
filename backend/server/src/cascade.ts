import type { FastifyBaseLogger } from "fastify";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { Session } from "./generated/prisma/client.js";
import { applyGate } from "./gate.js";
import type { LlmProvider } from "./llm.js";
import { readTranscript } from "./storage.js";
import { buildTriageInput, runStage1 } from "./stage1.js";
import type { Stage0Session, TriageResponse } from "./stage1.js";
import { buildDeepInput, runStage2 } from "./stage2.js";
import type { DeepDiff, Signal } from "./stage2.js";

export type CascadeStage = "heuristics" | "flash" | "pro";

export interface CascadeResult {
  /** The last stage that ran, which is what `Analysis.stage` records (§5.1). */
  stage: CascadeStage;
  /** Sessions whose transcript was actually read. */
  sessionIds: string[];
  candidates: number;
  triage?: TriageResponse;
  /** What the publication gate decided (§7.6) — the code decides, not the model. */
  publish: boolean;
  /** Signals for the report: deduped, thresholded, ordered, capped. */
  signals: Signal[];
  /**
   * Every signal that survived cleanup, including the ones the display
   * threshold keeps out of the comment: the report page shows the lot (§9).
   */
  signalsAll: Signal[];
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

/** Stage 2 needs the raw text as well, so the loader keeps it alongside the parse. */
interface Loaded extends Stage0Session {
  raw: string;
}

/**
 * A session whose raw transcript is unreadable is dropped rather than failing
 * the pull request: the remaining sessions still carry signal, and retrying
 * cannot bring a lost file back.
 */
async function load(
  sessions: readonly Session[],
  log: FastifyBaseLogger,
): Promise<{ parsed: Loaded[]; ids: string[] }> {
  const parsed: Loaded[] = [];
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
    parsed.push({ session, stage0: runStage0(session), raw: text });
    ids.push(row.id);
  }

  return { parsed, ids };
}

/**
 * The three stages of §7. Each one can end the analysis in `SILENT`, and the
 * expensive stage never runs on a pull request the cheap ones already cleared.
 * Publication itself is the caller's job: this function only decides.
 *
 * `fetchDiff` is a thunk, not a value: stage 2 is its only consumer, so a pull
 * request that goes silent at stage 0 or 1 costs no GitHub call and cannot fail
 * the job on a transient API error.
 */
export async function runCascade(
  sessions: readonly Session[],
  provider: LlmProvider,
  log: FastifyBaseLogger,
  fetchDiff: () => Promise<DeepDiff>,
): Promise<CascadeResult> {
  const startedAt = Date.now();
  const silent = (stage: CascadeStage, rest: Partial<CascadeResult> = {}): CascadeResult => ({
    stage,
    sessionIds: [],
    candidates: 0,
    publish: false,
    signals: [],
    signalsAll: [],
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    durationMs: Date.now() - startedAt,
    ...rest,
  });

  let parsed: Loaded[];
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

  let deep;
  try {
    const deepInput = buildDeepInput(
      parsed.map(({ session, stage0, raw }) => ({
        sessionId: session.sessionId,
        raw,
        candidates: stage0.candidates,
      })),
      await fetchDiff(),
      triage.triage,
    );
    deep = await runStage2(deepInput, provider);
  } catch (cause) {
    throw new CascadeError("pro", cause);
  }

  // Both stages are billed to this analysis, so the costs add up rather than replace.
  const total = {
    ...usage,
    tokensIn: usage.tokensIn + deep.usage.tokensIn,
    tokensOut: usage.tokensOut + deep.usage.tokensOut,
    costUsd: usage.costUsd + deep.usage.costUsd,
  };

  const gate = applyGate(deep.signals);
  log.info(
    {
      ...total,
      triage: undefined,
      returned: deep.signals.length,
      kept: gate.kept.length,
      display: gate.display.length,
      publish: gate.publish,
    },
    gate.publish ? "publication gate passed" : "publication gate held the comment back",
  );

  return {
    ...silent("pro", total),
    publish: gate.publish,
    signals: gate.display,
    signalsAll: gate.kept,
  };
}
