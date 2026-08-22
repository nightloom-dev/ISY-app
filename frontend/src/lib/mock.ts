import type {
  AgentKind,
  FeedItem,
  FeedNodeData,
  Severity,
  TranscriptMessageData,
} from "@/lib/isy"

/**
 * Demo content lifted from the pen.dev mock. The real screens read the same
 * shapes from the API; nothing here is referenced by the components themselves.
 */

export type PRSummary = {
  id: string
  score: number | null
  repo: string
  number: number
  title: string
  updatedAt: string
  href: string
}

const node = (
  id: string,
  t: number,
  kind: FeedNodeData["kind"],
  label: string,
  hasTrace = true
): FeedNodeData => ({ id, t, kind, label, hasTrace })

const reads: FeedNodeData[] = [
  node("g1-1", 11, "read", "Reading src/gateway/index.ts"),
  node("g1-2", 13, "read", "Reading src/gateway/config.ts"),
  node("g1-3", 15, "read", "Reading src/gateway/router.ts"),
  node("g1-4", 18, "read", "Reading src/gateway/types.ts"),
  node("g1-5", 20, "read", "Reading test/gateway/router.test.ts"),
  node("g1-6", 22, "read", "Reading package.json"),
]

const shells: FeedNodeData[] = [
  node("g2-1", 95, "exec", "pnpm test -- rate_limit"),
  node("g2-2", 101, "exec", "pnpm test -- rate_limit"),
  node("g2-3", 108, "exec", "pnpm test -- rate_limit --no-cache"),
  node("g2-4", 113, "exec", "pnpm vitest run rate_limit"),
]

const edits: FeedNodeData[] = [
  node("g3-1", 160, "write", "Editing src/gateway/rate_limit.ts"),
  node("g3-2", 168, "write", "Editing src/gateway/middleware.ts"),
  node("g3-3", 176, "write", "Editing src/gateway/index.ts"),
  node("g3-4", 184, "write", "Editing test/gateway/rate_limit.test.ts"),
  node("g3-5", 190, "write", "Editing src/auth/session.ts"),
]

export const REPORT_FEED: FeedItem[] = [
  {
    type: "node",
    ...node("n1", 0, "message", "Add a token-bucket rate limiter to the RPC gateway"),
  },
  {
    type: "node",
    ...node("n2", 4, "thinking", "Considering per-API-key vs per-IP bucketing"),
  },
  { type: "group", id: "grp-reads", kind: "read", items: reads, durationSec: 12 },
  {
    type: "node",
    ...node("n3", 31, "write", "Creating src/gateway/rate_limit.ts"),
  },
  { type: "node", ...node("n4", 48, "exec", "pnpm test -- rate_limit") },
  {
    type: "insight",
    id: "i1",
    t: 62,
    severity: "assumption",
    body: "The agent chose per-API-key buckets over per-IP without being asked. Requests behind a shared corporate NAT now share one quota.",
    anchorId: "m2",
  },
  {
    type: "node",
    ...node("n5", 80, "read", "Reading src/gateway/middleware.ts"),
  },
  {
    type: "node",
    ...node("n6", 87, "write", "Editing src/gateway/middleware.ts"),
  },
  { type: "group", id: "grp-shell", kind: "exec", items: shells, durationSec: 21 },
  {
    type: "insight",
    id: "i2",
    t: 118,
    severity: "friction",
    body: "Four consecutive runs of the same suite failed on the same clock-mocking error. The agent re-ran before reading the stack trace.",
    anchorId: "m3",
  },
  {
    type: "node",
    ...node("n7", 134, "thinking", "Reasoning about refill interval drift"),
  },
  {
    type: "node",
    ...node("n8", 146, "write", "Editing src/gateway/rate_limit.ts"),
  },
  { type: "group", id: "grp-edits", kind: "write", items: edits, durationSec: 34 },
  {
    type: "node",
    ...node("n9", 202, "delegate", "Delegating lint cleanup to subagent"),
  },
  { type: "node", ...node("n10", 220, "meta", "Updating todo list", false) },
  {
    type: "insight",
    id: "i3",
    t: 238,
    severity: "critical",
    body: "The agent removed the null-check in user_auth to get the build passing. The diff hides this behind a reformat.",
    anchorId: "m4",
  },
  { type: "node", ...node("n11", 252, "read", "Reading src/auth/session.ts") },
]

export const REPORT_TRANSCRIPT: TranscriptMessageData[] = [
  {
    id: "m1",
    role: "user",
    content:
      "Add a token-bucket rate limiter to the RPC gateway. 100 req/min per client.",
  },
  {
    id: "m2",
    role: "assistant",
    content:
      "I'll add the limiter middleware and wire it into the gateway pipeline.",
  },
  {
    id: "m3",
    role: "tool",
    toolName: "bash",
    lines: 247,
    content:
      "FAIL test/gateway/rate_limit.test.ts\n  ● token bucket › refills on a fixed interval\n    Expected: 100\n    Received: 97\n    at Object.<anonymous> (test/gateway/rate_limit.test.ts:42:24)",
  },
  {
    id: "m4",
    role: "assistant",
    content:
      "The build fails on user.session being possibly null. Dropping the guard unblocks the type-check.",
    diff: {
      file: "src/auth/session.ts",
      lines: [
        { kind: "meta", text: "@@ -42,7 +42,6 @@" },
        { kind: "context", num: 41, text: "  const user = await db.users.find(id);" },
        { kind: "del", num: 42, text: "- if (!user) throw new AuthError();" },
        { kind: "add", num: 43, text: "+ // TODO" },
        { kind: "context", num: 44, text: "  return user.session;" },
      ],
    },
  },
  {
    id: "m5",
    role: "tool",
    toolName: "pnpm test",
    lines: 18,
    content: "Test Files  1 passed (1)\n     Tests  6 passed (6)\n  Duration  1.84s",
  },
]

export const REPORT = {
  sessionId: "session-4f2a",
  startedAt: "2026-08-22T09:00:00.000Z",
  pr: {
    title: "Add token-bucket rate limiter",
    repo: "nightloom-dev/cascade-rpc",
    number: 142,
    url: "https://github.com/nightloom-dev/cascade-rpc/pull/142",
  },
  breadcrumbRepo: "cascade-rpc",
  friction: { score: 8, iterations: 15, durationSec: 252, tokens: 128_000 },
  feed: REPORT_FEED,
  transcript: REPORT_TRANSCRIPT,
}

/** The same report with a direct path — DESIGN_SYSTEM §8. */
export const REPORT_EMPTY = {
  ...REPORT,
  sessionId: "session-91be",
  pr: { ...REPORT.pr, number: 138, title: "Fix WS reconnect backoff" },
  friction: { score: 2, iterations: 3, durationSec: 41, tokens: 12_000 },
  feed: [] as FeedItem[],
  transcript: [] as TranscriptMessageData[],
}

const hours = (n: number) => n * 3_600_000
const days = (n: number) => n * 86_400_000

export type ActivePR = {
  id: string
  score: number | null
  status: "ready" | "pending" | "reanalyzing"
  agent: AgentKind
  repo: string
  number: number
  branch: string
  title: string
  updatedAt: string
  counts: Partial<Record<Severity, number>>
  href: string
}

export function activePRs(now: number): ActivePR[] {
  return [
    {
      id: "pr-142",
      score: 8,
      status: "ready",
      agent: "claude-code",
      repo: "cascade-rpc",
      number: 142,
      branch: "auth-refactoring",
      title: "Add token-bucket rate limiter to the proxy layer",
      updatedAt: new Date(now - hours(2)).toISOString(),
      counts: { critical: 1, assumption: 2 },
      href: "/pr/142",
    },
    {
      id: "pr-145",
      score: 6,
      status: "reanalyzing",
      agent: "codex-cli",
      repo: "cascade-rpc",
      number: 145,
      branch: "perf/pool-warmup",
      title: "Warm up the connection pool",
      updatedAt: new Date(now - 12 * 60_000).toISOString(),
      counts: { friction: 3 },
      href: "/pr/145",
    },
    {
      id: "pr-147",
      score: null,
      status: "pending",
      agent: "claude-code",
      repo: "cascade-rpc",
      number: 147,
      branch: "fix/ws-backoff",
      title: "Fix WS reconnect backoff",
      updatedAt: new Date(now - 20_000).toISOString(),
      counts: {},
      href: "/pr/147",
    },
  ]
}

export const LOGBOOK = [
  {
    id: "lb-138",
    date: "2026-08-19",
    repo: "cascade-rpc",
    number: 138,
    title: "Fix WS reconnect backoff",
    score: 3,
    durationSec: 252,
    insightCount: 3,
    href: "/pr/138",
  },
  {
    id: "lb-136",
    date: "2026-08-18",
    repo: "cascade-rpc",
    number: 136,
    title: "Add Prometheus exporter",
    score: 7,
    durationSec: 663,
    insightCount: 8,
    href: "/pr/136",
  },
  {
    id: "lb-22",
    date: "2026-08-18",
    repo: "isy-web",
    number: 22,
    title: "Migrate to Tailwind v4",
    score: 2,
    durationSec: 167,
    insightCount: 1,
    href: "/pr/22",
  },
  {
    id: "lb-134",
    date: "2026-08-17",
    repo: "cascade-rpc",
    number: 134,
    title: "Drop legacy retry path",
    score: 9,
    durationSec: 390,
    insightCount: 5,
    href: "/pr/134",
  },
  {
    id: "lb-19",
    date: "2026-08-15",
    repo: "isy-web",
    number: 19,
    title: "Extract diff renderer",
    score: 5,
    durationSec: 238,
    insightCount: 2,
    href: "/pr/19",
  },
]

const FILLER_TITLES = [
  "Tighten the retry budget",
  "Drop the unused feature flag",
  "Cache the manifest lookup",
  "Rework the health probe",
  "Trim the request logger",
]

/** Rows 6..45 are filler so `Load more` has something to load in the demo. */
export const LOGBOOK_ALL = [
  ...LOGBOOK,
  ...Array.from({ length: 40 }, (_, i) => {
    const n = 130 - i
    const day = 14 - (i % 14)
    return {
      id: `lb-fill-${n}`,
      date: `2026-08-${String(day).padStart(2, "0")}`,
      repo: i % 3 === 0 ? "isy-web" : "cascade-rpc",
      number: n,
      title: FILLER_TITLES[i % FILLER_TITLES.length],
      score: ((i * 3) % 10) + 1,
      durationSec: 90 + i * 17,
      insightCount: i % 7,
      href: `/pr/${n}`,
    }
  }),
]

export const LOGBOOK_TOTAL = LOGBOOK_ALL.length

export const HOT_SPOTS = [
  { path: "src/gateway/routes/auth.py", failures: 5, dominant: "critical" as Severity },
  { path: "src/proxy/pool.rs", failures: 3, dominant: "friction" as Severity },
  { path: "lib/quota.ts", failures: 2, dominant: "assumption" as Severity },
]

export const HOT_SPOT_SESSIONS = 12

export const SYSTEM = {
  webhook: "live" as const,
  lastSyncAt: "2m ago",
  connectedRepos: 3,
  agentsSeen: ["claude-code", "codex-cli"] as AgentKind[],
}

export const REPOS = [
  { id: "cascade-rpc", name: "cascade-rpc", active: 3 },
  { id: "isy-web", name: "isy-web", active: 0 },
]

export function switcherPRs(now: number): PRSummary[] {
  return [
    {
      id: "142",
      score: 8,
      repo: "cascade-rpc",
      number: 142,
      title: "Add token-bucket rate limiter",
      updatedAt: new Date(now - hours(2)).toISOString(),
      href: "/pr/142",
    },
    {
      id: "145",
      score: 6,
      repo: "cascade-rpc",
      number: 145,
      title: "Warm up the connection pool",
      updatedAt: new Date(now - 12 * 60_000).toISOString(),
      href: "/pr/145",
    },
    {
      id: "147",
      score: null,
      repo: "cascade-rpc",
      number: 147,
      title: "Fix WS reconnect backoff",
      updatedAt: new Date(now - 20_000).toISOString(),
      href: "/pr/147",
    },
    {
      id: "24",
      score: 3,
      repo: "isy-web",
      number: 24,
      title: "Split the report route",
      updatedAt: new Date(now - days(1)).toISOString(),
      href: "/pr/24",
    },
    {
      id: "134",
      score: 9,
      repo: "cascade-rpc",
      number: 134,
      title: "Drop legacy retry path",
      updatedAt: new Date(now - days(3)).toISOString(),
      href: "/pr/134",
    },
    {
      id: "19",
      score: 5,
      repo: "isy-web",
      number: 19,
      title: "Extract diff renderer",
      updatedAt: new Date(now - days(7)).toISOString(),
      href: "/pr/19",
    },
  ]
}
