import {
  Brain,
  FilePen,
  GitFork,
  ListTodo,
  MessageSquare,
  OctagonAlert,
  Search,
  Terminal,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react"

export type Severity = "critical" | "friction" | "assumption"

export type NodeKind =
  | "message"
  | "thinking"
  | "read"
  | "write"
  | "exec"
  | "delegate"
  | "meta"

export type FeedNodeData = {
  id: string
  t: number
  kind: NodeKind
  label: string
  hasTrace: boolean
  /** What the call was about - a file basename. Runs are cut on it. */
  target?: string
  /** The path the label shortened. Absent when the label already shows it whole. */
  path?: string
  /** Reasoning and assistant prose: a run swallows these instead of listing them. */
  quiet?: boolean
  /** Identical calls folded into this one. Absent when nothing folded. */
  repeat?: number
  /** Thinking and prose folded into this row. Absent when nothing folded. */
  absorbed?: number
}

export type FeedItem =
  | ({ type: "node" } & FeedNodeData)
  | {
      type: "group"
      id: string
      kind: NodeKind
      items: FeedNodeData[]
      /** `Edited core.py`. Absent when the run has no single object to name. */
      label?: string
      /** First node to last, in seconds. */
      durationSec?: number
      /** Thinking and prose the run swallowed. */
      absorbed?: number
    }
  | {
      type: "insight"
      id: string
      t: number
      severity: Severity
      body: string
      anchorId: string
    }
  | {
      type: "pause"
      id: string
      /** Where the silence starts, on the section's active clock. */
      t: number
      /** How long it lasted, in wall seconds. */
      gapSec: number
      /** ISO of the moment work resumed. Printed when the pause crossed a day. */
      resumedAt: string
      /** The silence crossed a calendar day (UTC). Absent when it did not. */
      dayBreak?: boolean
    }

export type AgentKind =
  | "claude-code"
  | "codex-cli"
  | "kimi-cli"
  | "gemini-cli"
  | "unknown"

export type Threshold = "ok" | "friction" | "critical"

/** DESIGN_SYSTEM §6 - fourteen event types collapsed into seven groups. */
export const KIND_ICON: Record<NodeKind, LucideIcon> = {
  message: MessageSquare,
  thinking: Brain,
  read: Search,
  write: FilePen,
  exec: Terminal,
  delegate: GitFork,
  meta: ListTodo,
}

/** COMPONENTS §B - plural label per group kind, named after what a human recognises. */
export const KIND_PLURAL: Record<NodeKind, string> = {
  message: "messages",
  thinking: "reasoning steps",
  read: "file reads",
  write: "file edits",
  exec: "shell commands",
  delegate: "subagent tasks",
  meta: "todo updates",
}

export const SEVERITY_ICON: Record<Severity, LucideIcon> = {
  critical: OctagonAlert,
  friction: TriangleAlert,
  assumption: Brain,
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  friction: "Friction",
  assumption: "Assumption",
}

export const SEVERITY_ORDER: Severity[] = ["critical", "friction", "assumption"]

/**
 * Tailwind cannot build class names at runtime, so every token-backed class is
 * spelled out here. `hoverBorder` / `hoverBg` derive the 45% border and the
 * "+2%" fill from the same token via color-mix - no literal colours.
 */
export const SEVERITY_CLASS: Record<
  Severity,
  {
    fg: string
    bg: string
    border: string
    line: string
    hoverBorder: string
    hoverBg: string
    selectedBorder: string
  }
> = {
  critical: {
    fg: "text-critical",
    bg: "bg-critical-bg",
    border: "border-critical-border",
    line: "bg-critical-line",
    hoverBorder:
      "group-hover/insight:border-[color-mix(in_srgb,var(--color-critical)_45%,transparent)]",
    hoverBg:
      "group-hover/insight:bg-[color-mix(in_srgb,var(--color-critical)_9%,transparent)]",
    selectedBorder: "border-critical",
  },
  friction: {
    fg: "text-friction",
    bg: "bg-friction-bg",
    border: "border-friction-border",
    line: "bg-friction-line",
    hoverBorder:
      "group-hover/insight:border-[color-mix(in_srgb,var(--color-friction)_45%,transparent)]",
    hoverBg:
      "group-hover/insight:bg-[color-mix(in_srgb,var(--color-friction)_9%,transparent)]",
    selectedBorder: "border-friction",
  },
  assumption: {
    fg: "text-assumption",
    bg: "bg-assumption-bg",
    border: "border-assumption-border",
    line: "bg-assumption-line",
    hoverBorder:
      "group-hover/insight:border-[color-mix(in_srgb,var(--color-assumption)_45%,transparent)]",
    hoverBg:
      "group-hover/insight:bg-[color-mix(in_srgb,var(--color-assumption)_10%,transparent)]",
    selectedBorder: "border-assumption",
  },
}

/** DESIGN_SYSTEM_PATCH §1 - CLEAN is the first of the three allowed greens. */
export const THRESHOLD_CLASS: Record<
  Threshold,
  { fg: string; bg: string; line: string }
> = {
  ok: { fg: "text-ok", bg: "bg-ok", line: "bg-ok-line" },
  friction: { fg: "text-friction", bg: "bg-friction", line: "bg-friction-line" },
  critical: { fg: "text-critical", bg: "bg-critical", line: "bg-critical-line" },
}

export const THRESHOLD_LABEL: Record<Threshold, string> = {
  ok: "CLEAN",
  friction: "FRICTION",
  critical: "CRITICAL",
}

export function thresholdOf(score: number): Threshold {
  if (score >= 8) return "critical"
  if (score >= 5) return "friction"
  return "ok"
}

export type DiffLineKind = "meta" | "context" | "add" | "del"

/** One token of syntax highlighting, attached by `lib/highlight.ts` on the server. */
export type CodeToken = { text: string; color?: string }

export type DiffLine = {
  kind: DiffLineKind
  /** Where the line sat before the edit. Absent on additions and hunk headers. */
  oldNum?: number
  /** Where it sits after. Absent on deletions and hunk headers. */
  newNum?: number
  /** The line itself, with no `+`/`-` marker: `kind` already carries the sign. */
  text: string
  /** Present once the page has run the diff through Shiki. */
  tokens?: CodeToken[]
}

export type UnifiedDiffData = {
  file: string
  lines: DiffLine[]
  /** Lines the server cut, so the view can say how many. */
  truncated?: number
}

/** One line of a file the agent read. No `kind`: nothing here changed. */
export type CodeLine = {
  num: number
  text: string
  /** Present once the page has run the file through Shiki. */
  tokens?: CodeToken[]
}

export type CodeBlockData = {
  file: string
  lines: CodeLine[]
  /** Lines the server cut, so the view can say how many. */
  truncated?: number
}

export type TranscriptRole = "user" | "assistant" | "tool"

export type TranscriptMessageData = {
  id: string
  /** The section it belongs to, as `ReportSession.index`. Absent on a report built before it was sent. */
  session?: number
  role: TranscriptRole
  content: string
  lines?: number
  toolName?: string
  diff?: UnifiedDiffData
  /** What a `Bash` call was asked to run, kept apart from what it printed. */
  command?: string
  /** The call ended in an error. Only ever set on tool messages. */
  failed?: boolean
  /** What a `Read` returned, as code rather than as output text. */
  code?: CodeBlockData
  defaultOpen?: boolean
}

/**
 * The shapes the API answers with. Mirrors `backend/server/src/dashboard.ts`
 * and `report-view.ts`: the server already speaks the front end's severities
 * and agent names, so nothing is translated on this side.
 */
export type PRStatus = "ready" | "pending" | "reanalyzing"

/**
 * Where the pull request itself is, as opposed to `PRStatus`, which is where its
 * analysis got to. Only the archive carries it: Zone 1 is open pull requests by
 * definition, so a card has nothing to say about state.
 */
export type PRState = "open" | "closed" | "merged"

export type PRSummary = {
  id: string
  score: number | null
  repo: string
  number: number
  title: string
  updatedAt: string
  href: string
}

export type ActivePR = PRSummary & {
  status: PRStatus
  agent: AgentKind
  branch: string
  counts: Partial<Record<Severity, number>>
}

/**
 * Why a run said what it said (`history.ts:verdictOf`). Derived server-side
 * from the outcome and the stage the cascade stopped at - silence is a decision
 * with a reason, and the history log is where the reason is printed.
 */
export type Verdict =
  | "published"
  | "reused"
  | "error"
  | "over_limit"
  | "no_sessions"
  | "no_candidates"
  | "triage_declined"
  | "below_threshold"
  | "nothing_found"

export const VERDICT_LABEL: Record<Verdict, string> = {
  published: "published",
  reused: "reused",
  error: "error",
  over_limit: "over limit",
  no_sessions: "no sessions",
  no_candidates: "no candidates",
  triage_declined: "triage declined",
  below_threshold: "below threshold",
  nothing_found: "nothing found",
}

/** What each verdict means, in the words a reader asking "why nothing?" needs. */
export const VERDICT_HINT: Record<Verdict, string> = {
  published: "A comment was posted on the pull request.",
  reused: "Nothing changed since the last run, so no model was called.",
  error: "The run failed before it reached a verdict.",
  over_limit: "The plan's analyses, or its runs on this pull request, ran out before a model was called.",
  no_sessions: "No session that edited files could be matched or read for this revision.",
  no_candidates: "The detectors found nothing worth paying a model for.",
  triage_declined: "Triage read the session and judged it not worth a deep analysis.",
  below_threshold: "The deep analysis found signals; the gate held them back.",
  nothing_found: "The deep analysis read the session and found nothing.",
}

/** Only `error` is worth colour: every other verdict is a normal day. */
export const VERDICT_CLASS: Partial<Record<Verdict, string>> = {
  error: "text-critical",
  published: "text-fg-muted",
}

export type HistoryMode = "prs" | "sessions"

export type HistoryRow = {
  id: string
  date: string
  repo: string
  number: number
  title: string
  state: PRState
  agent: AgentKind
  verdict: Verdict
  score: number
  durationSec: number
  insightCount: number
  /** Runs on this pull request inside the window - how long the chain is. */
  runs: number
  href: string
}

/**
 * Which half of the screen is being read. `work` hides pull requests ISY was
 * silent about; `clean` is that quiet half on its own. The server answers one
 * tab at a time and always carries both counts, so the tab strip can name the
 * other one without a second request.
 */
export type DashboardView = "work" | "clean"

export type ViewCounts = Record<DashboardView, number>

export function parseView(value: string | undefined): DashboardView {
  return value === "clean" ? "clean" : "work"
}

/** One upload, including the ones no pull request ever claimed. */
export type SessionLogRow = {
  id: string
  date: string
  agent: AgentKind
  repo: string
  branch: string
  durationSec: number
  /** Null means no version of this session has been parsed yet. */
  hasFileEdits: boolean | null
  pr: { repo: string; number: number; href: string } | null
}

/** One run inside a pull request's chain, with the delta against the run before. */
export type RunRow = {
  id: string
  at: string
  sha: string | null
  stage: string | null
  verdict: Verdict
  insightCount: number
  added: number
  resolved: number
  href: string
}

export type TrendBucket = {
  start: string
  prs: number
  counts: Record<Severity, number>
}

export type SpendSummary = {
  runs: number
  reused: number
  paid: number
  costUsd: number
  tokensIn: number
  tokensOut: number
  medianDurationMs: number | null
}

/**
 * The one window on the history screen: the log, the trend strip and every
 * panel beside them are counted over it. Weeks, because the trend buckets by
 * week - a window shorter than a few of them would be a chart with two bars.
 */
export const HISTORY_WINDOWS = [
  { weeks: 4, label: "4 weeks" },
  { weeks: 12, label: "12 weeks" },
  { weeks: 26, label: "26 weeks" },
  { weeks: 52, label: "52 weeks" },
] as const

export const DEFAULT_HISTORY_WEEKS = 12

export type CleanPrs = {
  clean: number
  prs: number
}

export type AgentStat = {
  agent: AgentKind
  prs: number
  signals: number
  perPr: number
}

export type CategoryCount = {
  category: string
  count: number
  dominant: Severity
}

export type HistorySummary = {
  weeks: number
  /** How wide one bar of the trend is: 1 on a short window, 7 on a long one. */
  trendUnitDays: number
  trend: TrendBucket[]
  categories: CategoryCount[]
  agents: AgentStat[]
  spend: SpendSummary
  cleanPrs: CleanPrs
}

/** `report.ts:CATEGORY_LABELS`, for the filter that has to name them. */
export const CATEGORY_LABEL: Record<string, string> = {
  abandoned_approach: "Abandoned approach",
  unverified_assumption: "Unverified assumption",
  known_gap: "Known gap",
  test_modified_to_pass: "Test weakened to pass",
  external_dependency: "New dependency",
  unverified_fix: "Never run after the change",
  error_suppressed: "Error suppressed",
  destructive_command: "Destructive command",
  user_correction_ignored: "Correction not applied",
  stale_context: "Resumed on stale context",
}

/** The CLI as a person names it - for panels with room for the whole word. */
export const AGENT_LABEL: Record<AgentKind, string> = {
  "claude-code": "Claude Code",
  "codex-cli": "Codex CLI",
  "kimi-cli": "Kimi CLI",
  "gemini-cli": "Gemini CLI",
  unknown: "Unknown",
}

/** Two letters, because the log has room for two. Full name lives in the tooltip. */
export const AGENT_SHORT: Record<AgentKind, string> = {
  "claude-code": "CC",
  "codex-cli": "CX",
  "kimi-cli": "KI",
  "gemini-cli": "GM",
  unknown: "··",
}

export type HotSpot = { path: string; failures: number; dominant: Severity }

export type HotSpotPeriod = "6h" | "24h" | "1d" | "2w" | "1m"
export type UserTier = "free" | "solo" | "pro" | "team"

/** Everything a free plan does not include is gated on this and nothing else. */
export function isPaidTier(tier: UserTier): boolean {
  return tier !== "free"
}

export interface HotSpotPeriodOption {
  id: HotSpotPeriod
  label: string
  /** Needs any paid plan - Solo is the cheapest, which is what the lock names. */
  paidOnly?: boolean
}

/**
 * Which periods each plan may ask for. The line between them is the server's
 * `FREE_WINDOW_DAYS` (`backend/server/src/account.ts`), which clamps free to a
 * day - so everything up to a day is unlocked here and everything past it is
 * not. A lock drawn stricter than the gate is its own kind of lie: it would
 * hide a period `?window=1d` hands over anyway.
 */
export const HOT_SPOT_PERIODS: readonly HotSpotPeriodOption[] = [
  { id: "6h", label: "6 hours", paidOnly: false },
  { id: "1d", label: "1 day", paidOnly: false },
  { id: "2w", label: "2 weeks", paidOnly: true },
  { id: "1m", label: "1 month", paidOnly: true },
] as const

export type SystemStatusData = {
  /**
   * Who is reading. The account id rather than the GitHub login, which can be
   * renamed out from under the history behind it. The only consumer is the
   * product analytics the `(app)` shell starts, and it is also the switch: no
   * id means a signed-out reader of a report, and nothing starts.
   */
  userId: string
  webhook: "live" | "degraded" | "down"
  /** ISO, or null when no webhook has ever arrived. Formatted for display by the page. */
  lastSyncAt: string | null
  connectedRepos: number
  agentsSeen: AgentKind[]
  /**
   * The plan, as a fact from the server rather than a default in a prop. It
   * rides on this endpoint because every product screen already asks for it,
   * and `/api/v1/account` - which also carries it - recomputes lifetime
   * counters the dashboard has no use for every 30 seconds.
   */
  tier: UserTier
  /**
   * Has anything on this account ever been analysed - what decides between the
   * onboarding and an empty tab. It rides here rather than on `/api/v1/history`
   * because that screen needs a paid plan and the dashboard does not.
   */
  analysedEver: boolean
}

/**
 * The account screen. Every number here is an aggregate the server computed,
 * and the two scopes are kept apart on purpose: `cycle` is the current month -
 * the only scope that can say whether the next push is still covered - while
 * `spend` covers `spend.weeks` and the panel says so.
 */
export type AccountData = {
  profile: {
    login: string
    githubId: number
    /** Derived from `githubId`, so a renamed account keeps its picture. */
    avatarUrl: string
    /** ISO. Null only if the account row vanished mid-request. */
    since: string | null
  }
  plan: {
    tier: UserTier
    /**
     * Analyses bought on top of the allowance, one credit each - the same unit
     * the meter below counts down, so the two numbers add up without a rate.
     */
    credits: number
    /** Seats sharing this pool. 1 outside a workspace. */
    seats: number
    /** End of the running term; null when there is none or it has already ended. */
    renewsAt: string | null
    /** Counted on the server: a browser in another zone would round differently. */
    daysLeft: number | null
  }
  /**
   * The current cycle - a UTC calendar month until a provider writes renewal
   * dates (`account.ts:cycleWindow`). Lifetime counters used to stand here and
   * answered nothing: they only grow.
   */
  cycle: {
    start: string
    resetsAt: string
    /** Null never happens in practice; the month boundary is always ahead of now. */
    resetsInDays: number | null
    /**
     * What the plan allows this cycle, and what is left of it. Paid model runs
     * rather than pull requests: that is the number the cascade counts before
     * it spends anything (`backend/server/src/billing.ts`), so it is the only
     * one whose countdown ends at the same moment the analyses do.
     */
    analyses: { used: number; limit: number; left: number }
    /** Pull requests analysed this cycle. A tally, not an allowance. */
    prs: number
    findings: number
    sessions: number
  }
  /**
   * This account's referral code and what it has brought in. The code is minted
   * the first time this screen is opened, so it is always here.
   */
  referral: {
    code: string
    /**
     * The whole link to share, or null when the server has no dashboard address
     * configured - the code still works typed into the box.
     */
    url: string | null
    /** Accounts that signed up on this code. */
    invited: number
    /** Credits this code has actually paid out, over all time. */
    earned: number
    /**
     * The cut of every payment those accounts make, as a fraction - printed as
     * a percentage. It is paid for as long as they keep paying, which is why
     * `invited` can stand well ahead of `earned`.
     */
    share: number
    /** What the invited account gets for arriving, in credits. */
    signupCredits: number
  }
  /** Repositories that have ever uploaded a session - a state, not a tally. */
  repos: number
  agents: AgentKind[]
  spend: SpendData
}

export type SpendData = {
  /** The window the numbers cover, in weeks. Printed beside them. */
  weeks: number
  runs: number
  /** Runs an unchanged stage 0 digest answered without calling a model. */
  reused: number
  /** Runs that actually cost something - not simply the ones that were not reused. */
  paid: number
  costUsd: number
  tokensIn: number
  tokensOut: number
  /** Null when no run in the window recorded a duration. */
  medianDurationMs: number | null
}

/**
 * One section of the report. Sessions are not glued into one timeline: each
 * restarts at `+00:00` and carries its own date, agent and model.
 */
export type ReportSession = {
  id: string
  /** 1-based, in start order. */
  index: number
  startedAt: string
  /** Active time: the session's clock with every pause taken out. */
  durationSec: number
  /** `t` of the last node - where the closing row sits. */
  endedAtSec: number
  agent: AgentKind
  /** Absent on agents whose transcript records no model. */
  model?: string
  items: FeedItem[]
}

export type ReportViewData = {
  analysisId: string
  pr: { title: string; repo: string; number: number; url: string }
  breadcrumbRepo: string
  /** Null without a verdict: no signals would print the clean band. */
  friction: { score: number; iterations: number; durationSec: number } | null
  /** What stopped a run that reached no verdict. */
  noVerdict: Verdict | null
  sessions: ReportSession[]
}

/**
 * The drawer's contents, which the page does not carry: the transcript is nine
 * tenths of a report's bytes and most readers never open it. Fetched from
 * `/pr/:id/transcript` the first time the drawer opens - through the page's own
 * route rather than the API, because the tokens are cut server-side (Shiki's
 * grammars are megabytes and have no business in the browser).
 */
export type TranscriptData = { transcript: TranscriptMessageData[] }

/**
 * Analysis settings, in the vocabulary `.isy.yml` uses - the same object
 * `isy settings` prints. Every key is optional: an absent one is not a default
 * value, it is this account asking for nothing at all.
 */
export type UserSettings = {
  disabled?: boolean
  categories?: string[]
  publish_confidence?: number
  display_confidence?: number
  max_signals?: number
  ignore_paths?: string[]
}

export type RepoConfigData = {
  disabled: boolean
  /** `null` is a file that said nothing, which leaves every category enabled. */
  categories: string[] | null
  thresholds: {
    publish_confidence: number
    display_confidence: number
    max_signals: number
  }
  ignore_paths: string[]
}

export type RepoConfigResponse = {
  repo: string
  /** `defaults`: no file. `unavailable`: we could not ask GitHub. */
  source: "file" | "defaults" | "unavailable"
  raw: string | null
  config: RepoConfigData
  /** The repository's rules narrowed by this account's - computed server-side. */
  effective: RepoConfigData
  categories: string[]
}

/**
 * One key the account signs with. The token itself is returned once, by the
 * request that created it, and is never stored - so every later read of a key
 * is the name, the ends of the string and the two dates.
 */
export type ApiKey = {
  id: string
  /** What it was called. Null on keys made before the screen could name them. */
  name: string | null
  /** `cli` is a key for `isy init`; `web` is a browser session's own cookie. */
  kind: "cli" | "web"
  /** `isy_abcd…wxyz`. Null on keys issued before previews were stored. */
  preview: string | null
  createdAt: string
  /** Null until something signs with it. */
  lastUsedAt: string | null
  /** The key this browser is signed in with: revoking it signs out. */
  current: boolean
}

export type ApiKeysResponse = {
  keys: ApiKey[]
  /** How many may be active at once. The form stops asking at this number. */
  max: number
}

/**
 * The code a waiting `isy init` put in the URL, or nothing.
 *
 * Shape only: the server is what decides whether a code is live
 * (`backend/server/src/pairing.ts`). This is here so a query string cannot put
 * arbitrary text on the screen or into the `returnTo` a sign-in carries.
 */
export function parseConnectCode(value: string | string[] | undefined): string | null {
  if (typeof value !== "string") return null
  const raw = value.trim().toUpperCase().replace(/-/g, "")
  return /^[A-Z0-9]{8}$/.test(raw) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : null
}
