import { createHash } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import { parseLines } from "isy/parser";
import { runStage0 } from "isy/stage0";
import type { Candidate, ParsedSession } from "isy/types";
import type { Session } from "./generated/prisma/client.js";
import { buildEvidence } from "./evidence.js";
import { applyGate } from "./gate.js";
import { maskSignals } from "./mask.js";
import { DEFAULT_CONFIG, candidateAllowed, matchBudget, signalAllowed } from "./repo-config.js";
import type { RepoConfig } from "./repo-config.js";
import { MalformedAnswer } from "./llm.js";
import type { LlmProvider } from "./llm.js";
import { readTranscript } from "./storage.js";
import { buildTriageInput, runStage1 } from "./stage1.js";
import type { Stage0Session, TriageResponse } from "./stage1.js";
import type { ContextSite } from "./context.js";
import { deepRequest, runStage2, splitDeepParts } from "./stage2.js";
import type { DeepDiff, Signal } from "./stage2.js";

export type CascadeStage = "heuristics" | "flash" | "pro";

/**
 * Total stage 0 weight at which the triage stage is skipped and the deep stage
 * runs unasked. Stage 1 exists to save money, not to protect the pull request —
 * `applyGate` does that, and it does it having seen the diff. Asking a model
 * that never sees tool results or file contents to also be conservative made it
 * decline work the heuristics had already made a case for.
 *
 * ponytail: a flat sum of weights, tuned against a real corpus as the gap
 * between one lone finding and several. Raised from 1.5 to 2.5 when the
 * detector set grew from four categories to seven: more kinds of finding means
 * a higher sum for the same session, and on the corpus 2.5 leaves the same
 * sessions above the line that 1.5 did before. Tunable without a deploy.
 */
export function deepWeightFloor(): number {
  return Number(process.env.ISY_DEEP_WEIGHT_FLOOR ?? 2.5);
}

/**
 * Kill switches for the two cheap stages, for measuring what the deep stage
 * finds when nothing filters ahead of it. `ISY_SKIP_STAGE0=1` stops stage 0
 * from ending the analysis — the detectors still run, because their candidates
 * are hints stage 2 reads and the digest the queue reuses, but a pull request
 * they found nothing in now reaches the model instead of going silent.
 * `ISY_SKIP_STAGE1=1` skips triage the same way a high stage 0 weight already
 * does. Neither touches `applyGate`: publication is still the code's decision.
 */
export function stageSkipped(stage: 0 | 1): boolean {
  return /^(1|true)$/i.test(process.env[`ISY_SKIP_STAGE${stage}`] ?? "");
}

/** What stage 0 concluded about one session, ready to be stored against it. */
export interface SessionDigest {
  id: string;
  /** The version it was computed from: a write-back onto a newer one is dropped. */
  contentHash: string;
  candidateHash: string;
  candidates: Candidate[];
  /**
   * Whether the session touched a file at all. Stored so `matchSessions` can
   * leave it out of every later run without opening the transcript again.
   */
  hasFileEdits: boolean;
}

export interface CascadeResult {
  /** The last stage that ran, which is what `Analysis.stage` records. */
  stage: CascadeStage;
  /** Sessions whose transcript was actually read. */
  sessionIds: string[];
  /**
   * Stage 0 per session, kept so the caller can store it. Computing it here
   * rather than when a session arrives means it costs one parse the first time
   * a pull request needs it and none on any later push that changed nothing.
   */
  digests: SessionDigest[];
  candidates: number;
  triage?: TriageResponse;
  /** What the publication gate decided — the code decides, not the model. */
  publish: boolean;
  /** Signals for the report: deduped, thresholded, ordered, capped. */
  signals: Signal[];
  /**
   * Every signal that survived cleanup, including the ones the display
   * threshold keeps out of the comment: the report page shows the lot.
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

/**
 * One model call, asked again at once when the model answered but not in the
 * shape asked for — empty, not JSON, or rejected by the stage's schema.
 *
 * Here and not in the queue: a queue retry reruns triage and every part of
 * stage 2 from the start, so one garbled part cost the whole analysis up to
 * four times over, and none of it was charged. Asked again here it costs that
 * one call, and the parts that answered are kept. A second malformed answer
 * ends the job (`llm.ts:isPermanentLlmFailure`): the same request twice in a
 * row is one this model does not answer, and the backoff would buy three more.
 * A timeout, a rate limit or a 5xx is not malformed and still goes to the queue.
 *
 * ponytail: the answer thrown away here, like a call that timed out, was billed
 * by the gateway and lands on no `Analysis` row, so `costUsd` under-reports and
 * no plan pays for it — one call per part at most. Carry the usage on
 * `MalformedAnswer` and add it to the total if it ever shows in the spend.
 */
async function askAgainIfMalformed<T>(
  call: () => Promise<T>,
  log: FastifyBaseLogger,
  stage: CascadeStage,
): Promise<T> {
  try {
    return await call();
  } catch (cause) {
    if (!(cause instanceof MalformedAnswer)) throw cause;
    log.warn({ stage, err: cause.message }, "malformed model answer, asking once more");
    return call();
  }
}

/** Stage 2 needs the raw text as well, so the loader keeps it alongside the parse. */
interface Loaded extends Stage0Session {
  raw: string;
}

/**
 * Categories a message may prove on its own. An assumption and a gap exist
 * nowhere but in what the agent said — there is no call to point at. Every
 * other category describes something the agent *did*, so a note about one has
 * to point at the doing.
 */
const PROSE_ANCHORED: ReadonlySet<string> = new Set(["unverified_assumption", "known_gap"]);

/**
 * Whether the only thing under this signal is the agent talking about its own
 * work: an assistant record that made no tool call.
 *
 * An agent that writes "that was wrong, fixing it" has already told the
 * reviewer everything such a note carries, and by the next call it has usually
 * fixed it. Repeating it back costs a read and says nothing the transcript did
 * not say out loud — so it is dropped here rather than published.
 */
function selfReported(signal: Signal, sessions: readonly Loaded[]): boolean {
  const anchor = signal.anchor;
  if (!anchor || PROSE_ANCHORED.has(signal.category)) return false;

  const session = sessions.find(({ session }) => session.sessionId === anchor.sessionId)?.session;
  const record = session?.byUuid.get(anchor.uuid);
  if (!session || !record) return false;

  const role = record.message?.role ?? record.type;
  return role === "assistant" && !session.toolUses.some((use) => use.uuid === anchor.uuid);
}

/**
 * Hangs the transcript trail on every signal the model returned, while the
 * parsed sessions are still in memory: the comment is rendered long after this
 * function returns, and re-reading the transcripts there would be a second
 * parse of the same megabytes.
 */
function attachEvidence(signals: readonly Signal[], sessions: readonly Loaded[]): Signal[] {
  const byId = new Map(sessions.map(({ session }) => [session.sessionId, session]));

  return signals.map((signal) => {
    const anchor = signal.anchor;
    if (!anchor) return signal;
    const session = byId.get(anchor.sessionId);
    const evidence = session ? buildEvidence(session, anchor.uuid) : undefined;
    return evidence ? { ...signal, evidence } : signal;
  });
}

/**
 * A session whose raw transcript is unreadable is dropped rather than failing
 * the pull request: the remaining sessions still carry signal, and retrying
 * cannot bring a lost file back.
 */
async function load(
  sessions: readonly Session[],
  log: FastifyBaseLogger,
): Promise<{ parsed: Loaded[]; ids: string[]; digests: SessionDigest[] }> {
  const parsed: Loaded[] = [];
  const ids: string[] = [];
  const digests: SessionDigest[] = [];

  for (const row of sessions) {
    let text: string;
    try {
      text = await readTranscript(row.rawPath);
    } catch (cause) {
      log.error({ err: cause, sessionId: row.id, rawPath: row.rawPath }, "cannot read transcript");
      continue;
    }
    const session = parseLines(text.split("\n"));
    const stage0 = runStage0(session);
    const hasFileEdits = session.meta.hasFileEdits;

    // A session that edited nothing is not part of this pull request's story:
    // the agent read, searched or answered a question, and the code under
    // review came from somewhere else. Keeping it would count a session the
    // report cannot say anything about, and put its records on the timeline.
    // The digest is still recorded — that is how the next push knows to skip it
    // before reading anything.
    if (hasFileEdits) {
      parsed.push({ session, stage0, raw: text });
      ids.push(row.id);
    } else {
      log.info({ sessionId: row.id }, "session edited no files, left out of the analysis");
    }

    digests.push({
      id: row.id,
      contentHash: row.contentHash,
      candidateHash: candidateDigest(stage0.candidates),
      candidates: stage0.candidates,
      hasFileEdits,
    });
  }

  return { parsed, ids, digests };
}

/** Stage 0 for each readable session, and nothing after it. */
export async function sessionDigests(
  sessions: readonly Session[],
  log: FastifyBaseLogger,
): Promise<SessionDigest[]> {
  return (await load(sessions, log)).digests;
}

/**
 * The three stages of the cascade. Each one can end the analysis in `SILENT`,
 * and the expensive stage never runs on a pull request the cheap ones already
 * cleared. Publication itself is the caller's job: this function only decides.
 *
 * `fetchDiff` is a thunk, not a value: stage 2 is its only consumer, so a pull
 * request that goes silent at stage 0 or 1 costs no GitHub call and cannot fail
 * the job on a transient API error. `fetchContext` is the same bargain one level
 * further out, and additionally advisory: it is the only input stage 2 can lose
 * and still be worth running, so its failure is swallowed rather than raised.
 */
export async function runCascade(
  sessions: readonly Session[],
  provider: LlmProvider,
  log: FastifyBaseLogger,
  fetchDiff: () => Promise<DeepDiff>,
  config: RepoConfig = DEFAULT_CONFIG,
  fetchContext: (
    diff: string,
    sessions: readonly ParsedSession[],
  ) => Promise<ContextSite[]> = async () => [],
  options: {
    /** Stage 2 requests the payer can afford; `stage2.ts:deepMaxPasses` when absent. */
    maxPasses?: number;
    /** Told, before any model call, that stage 2 would read the sessions in more than one part. */
    onParts?: (parts: number) => Promise<void>;
  } = {},
): Promise<CascadeResult> {
  const startedAt = Date.now();
  const silent = (stage: CascadeStage, rest: Partial<CascadeResult> = {}): CascadeResult => ({
    stage,
    sessionIds: [],
    digests: [],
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

  let loaded: Loaded[];
  let ids: string[];
  let digests: SessionDigest[];
  try {
    ({ parsed: loaded, ids, digests } = await load(sessions, log));
  } catch (cause) {
    throw new CascadeError("heuristics", cause);
  }

  /*
   * What the repository asked to see. Applied here rather than in the
   * gate alone so a switched-off category costs nothing: it cannot pay for a
   * triage call, and it cannot push the weight over the deep-analysis floor.
   *
   * The digests above keep every candidate: they are what stage 0 found in that
   * session, and the reuse check compares them across runs. Filtering them by a
   * config that can change between two pushes would make a session's identity
   * depend on the branch it was analysed from.
   */
  const budget = matchBudget();
  const parsed: Loaded[] = loaded.map((entry) => ({
    ...entry,
    stage0: {
      ...entry.stage0,
      candidates: entry.stage0.candidates.filter((candidate) => candidateAllowed(candidate, config, budget)),
    },
  }));

  const candidates = parsed.reduce((total, { stage0 }) => total + stage0.candidates.length, 0);
  if (candidates === 0 && !stageSkipped(0)) {
    log.info({ sessions: ids.length }, "stage 0 found no candidates, staying silent");
    return silent("heuristics", { sessionIds: ids, digests });
  }
  // Nothing to analyse is nothing to analyse, switch or no switch.
  if (parsed.length === 0) return silent("heuristics", { sessionIds: ids, digests });

  // Laid out before triage, although only stage 2 reads them: a run that takes
  // several requests is a long wait, and the pull request should hear so while
  // the first call is still out rather than after the last one is back.
  const parts = splitDeepParts(
    parsed.map(({ session, stage0, raw }) => ({
      sessionId: session.sessionId,
      raw,
      candidates: stage0.candidates,
    })),
    undefined,
    options.maxPasses,
  );
  if (parts.length > 1) await options.onParts?.(parts.length);

  const weight = parsed.reduce(
    (total, { stage0 }) =>
      total + stage0.candidates.reduce((sum, candidate) => sum + candidate.weight, 0),
    0,
  );

  let triage: {
    triage: TriageResponse;
    usage: { tokensIn: number; tokensOut: number; costUsd: number };
  };

  // The heuristics already carry the case, or triage is switched off. Either
  // way, paying a model to agree is a round trip that can only subtract.
  const bypass = stageSkipped(1)
    ? "triage is switched off, so every session with a transcript is read in full"
    : weight >= deepWeightFloor()
      ? "the deterministic detectors found enough on their own"
      : undefined;

  if (bypass) {
    log.info({ weight, candidates, skipped: stageSkipped(1) }, "skipping triage");
    triage = {
      triage: {
        worth_deep_analysis: true,
        reason: bypass,
        likely_categories: [
          ...new Set(parsed.flatMap(({ stage0 }) => stage0.candidates.map((c) => c.category))),
        ],
      },
      usage: { tokensIn: 0, tokensOut: 0, costUsd: 0 },
    };
  } else {
    try {
      const input = buildTriageInput(parsed);
      triage = await askAgainIfMalformed(() => runStage1(input, provider), log, "flash");
    } catch (cause) {
      throw new CascadeError("flash", cause);
    }
  }

  const usage = {
    sessionIds: ids,
    digests,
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
    const diff = await fetchDiff();

    // Advisory input, so its own try: a rate-limited search must not cost the
    // analysis a stage 2 the diff and the transcripts alone can still carry.
    let context: ContextSite[] = [];
    try {
      context = await fetchContext(
        diff.text,
        parsed.map(({ session }) => session),
      );
    } catch (cause) {
      log.info({ err: cause }, "call site context unavailable, analysing without it");
    }

    // All parts at once: the comment waits for the slowest request rather than
    // for all of them in a row.
    deep = await Promise.all(
      parts.map((part) => {
        const input = deepRequest(part, diff, triage.triage, context);
        return askAgainIfMalformed(() => runStage2(input, provider), log, "pro");
      }),
    );
  } catch (cause) {
    throw new CascadeError("pro", cause);
  }

  // Both stages, and every part of the second, land on this one row, so the
  // costs add up rather than replace.
  const total = deep.reduce(
    (sum, { usage: part }) => ({
      ...sum,
      tokensIn: sum.tokensIn + part.tokensIn,
      tokensOut: sum.tokensOut + part.tokensOut,
      costUsd: sum.costUsd + part.costUsd,
    }),
    usage,
  );
  // A note two parts both found is merged by the gate, like one two sessions share.
  const signals = deep.flatMap((part) => part.signals);

  // Stage 2 names its own categories and files, so the repository's settings
  // are applied to what it returned as well, not only to what it was given.
  // Masking here takes a home off a path the model spelled out; it cannot make
  // one repository-relative, because the working directory was masked out of
  // the transcript before the model saw it and the server never learns one.
  // Everything stage 2 read was relative already, so a path that comes back
  // absolute is one it invented: `ignore_paths` will not match it and
  // `report.ts:fileLink` prints it rather than linking a file GitHub has not
  // got. Keeping them relative is rule 8 of the prompt; this is the floor.
  const grounded = maskSignals(signals).filter((signal) => !selfReported(signal, parsed));
  // A budget of their own: the candidates may have spent the run's, and these
  // are the notes that get published.
  const signalBudget = matchBudget();
  const allowed = attachEvidence(grounded, parsed).filter((signal) =>
    signalAllowed(signal, config, signalBudget),
  );
  const gate = applyGate(allowed, config.thresholds);
  log.info(
    {
      ...total,
      triage: undefined,
      parts: deep.length,
      returned: signals.length,
      selfReported: signals.length - grounded.length,
      allowed: allowed.length,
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

/**
 * Identity of a stage 0 result. Two runs over the same candidates produce the
 * same digest, so a pull request whose heuristics have not moved can reuse the
 * verdict the model stages already paid for.
 *
 * `detail` is part of it: a candidate whose wording changed is a different
 * finding as far as stage 1 and stage 2 are concerned.
 */
export function candidateDigest(candidates: readonly Candidate[]): string {
  const rows = candidates
    .map((candidate) =>
      [
        candidate.category,
        candidate.filePath ?? "",
        candidate.uuid ?? "",
        candidate.toolUseId ?? "",
        candidate.recordIndex,
        candidate.detail,
      ].join("\u0000"),
    )
    .sort();
  return `sha256:${createHash("sha256").update(rows.join("\u0001")).digest("hex")}`;
}

/** One digest for every session a pull request matched, order-independent. */
export function prCandidateDigest(sessionDigests: readonly string[]): string {
  return `sha256:${createHash("sha256").update([...sessionDigests].sort().join("\u0001")).digest("hex")}`;
}
