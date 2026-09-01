import { Brain, ChevronDown, History, OctagonAlert, SquareDot, TriangleAlert, X } from "lucide-react"

import { cn } from "@/lib/utils"

import { Feed, type LandingFeedRow } from "./feed"

const FEED: LandingFeedRow[] = [
  { kind: "node", at: "+00:00", icon: "message", label: "Add a token-bucket rate limiter to the RPC gateway" },
  { kind: "node", at: "+00:04", icon: "thinking", label: "Considering per-API-key vs per-IP bucketing" },
  { kind: "group", at: "+00:11", label: "6 file reads", duration: "12s" },
  { kind: "node", at: "+00:31", icon: "write", label: "Creating src/gateway/rate_limit.ts" },
  { kind: "node", at: "+00:48", icon: "exec", label: "pnpm test -- rate_limit" },
  {
    kind: "insight",
    at: "+01:02",
    severity: "assumption",
    body: "The agent chose per-API-key buckets over per-IP without being asked. Requests behind a shared corporate NAT now share one quota.",
    cta: "View in console →",
  },
  { kind: "node", at: "+01:20", icon: "read", label: "Reading src/gateway/middleware.ts" },
  { kind: "node", at: "+01:27", icon: "write", label: "Editing src/gateway/middleware.ts" },
]

/** The one group the replica shows open, so the nesting is visible at a glance. */
const OPEN_GROUP = {
  at: "+01:35",
  label: "4 shell commands",
  duration: "21s",
  items: [
    { at: "+01:35", label: "pnpm test -- rate_limit" },
    { at: "+01:41", label: "pnpm test -- rate_limit" },
    { at: "+01:48", label: "pnpm test -- rate_limit --no-cache" },
    { at: "+01:53", label: "pnpm vitest run rate_limit" },
  ],
}

const FEED_TAIL: LandingFeedRow[] = [
  {
    kind: "insight",
    at: "+01:58",
    severity: "friction",
    body: "Four consecutive runs of the same suite failed on the same clock-mocking error. The agent re-ran before reading the stack trace.",
    cta: "View in console →",
  },
  { kind: "node", at: "+02:14", icon: "thinking", label: "Reasoning about refill interval drift" },
  { kind: "node", at: "+02:26", icon: "write", label: "Editing src/gateway/rate_limit.ts" },
  { kind: "group", at: "+02:40", label: "5 file edits", duration: "34s" },
  { kind: "node", at: "+03:22", icon: "delegate", label: "Delegating lint cleanup to subagent" },
  { kind: "node", at: "+03:40", icon: "meta", label: "Updating todo list" },
  {
    kind: "insight",
    at: "+03:58",
    severity: "critical",
    body: "The agent removed the null-check in user_auth to get the build passing. The diff hides this behind a reformat.",
    cta: "View in console →",
  },
  { kind: "node", at: "+04:12", icon: "read", label: "Reading src/auth/session.ts" },
]

const SUMMARY = [
  { Icon: OctagonAlert, count: "2", className: "text-critical" },
  { Icon: TriangleAlert, count: "5", className: "text-friction" },
  { Icon: Brain, count: "3", className: "text-assumption" },
]

/**
 * A still of the report page, not the page itself. `ReportView` needs a full
 * `ReportViewData` payload plus drawer state; the landing wants a picture, so
 * it draws one and stays out of the product's data contract.
 */
export function ReportReplica() {
  return (
    <div className="h-[800px] w-[1136px] overflow-hidden rounded-landing border border-border-default bg-panel md:w-full">
      <div className="flex h-full bg-canvas">
        <GlobalRail />
        <SummaryRail />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden pt-6">
          <div className="flex items-center gap-2 border-b border-border-subtle pb-3 text-l-caption">
            <span className="text-fg-muted">cascade-rpc</span>
            <span className="text-fg-faint">/</span>
            <span className="truncate text-fg-strong">
              #142 Add token-bucket rate limiter
            </span>
            <ChevronDown aria-hidden className="size-3 shrink-0 text-fg-muted" />
            <span className="flex-1" />
            <span className="shrink-0 font-mono text-l-code-sm text-fg-faint">
              ⌘K
            </span>
          </div>

          <div className="flex flex-col overflow-hidden">
            <Feed rows={FEED} surface="canvas" />
            <OpenGroup />
            <Feed rows={FEED_TAIL} surface="canvas" />
          </div>
        </div>

        <Drawer />
      </div>
    </div>
  )
}

function GlobalRail() {
  return (
    <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border-default py-2">
      <span className="flex h-12 w-full items-center justify-center">
        <SquareDot aria-hidden className="size-5 text-fg-strong" />
      </span>
      <span className="flex h-12 w-full items-center justify-center">
        <History aria-hidden className="size-4.5 text-fg-muted" />
      </span>
      <span className="flex-1" />
      <span className="flex h-12 w-full items-center justify-center">
        <span aria-hidden className="size-1.5 rounded-full bg-ok" />
      </span>
    </div>
  )
}

function SummaryRail() {
  return (
    <div className="flex w-14 shrink-0 flex-col items-center gap-4 border-r border-border-default bg-panel py-4">
      {SUMMARY.map(({ Icon, count, className }) => (
        <span key={count} className="flex flex-col items-center gap-1">
          <Icon aria-hidden className={cn("size-3.5", className)} />
          <span className={cn("tabular font-mono text-l-code-sm", className)}>
            {count}
          </span>
        </span>
      ))}
    </div>
  )
}

function OpenGroup() {
  return (
    <div className="flex w-full flex-col gap-px">
      <div className="flex h-7 w-full items-center">
        <div className="flex w-14 shrink-0 items-center justify-end">
          <time className="tabular font-mono text-l-code-sm text-fg-muted">
            {OPEN_GROUP.at}
          </time>
        </div>
        <div className="relative flex w-6 shrink-0 items-center justify-center self-stretch">
          <span
            aria-hidden
            className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border-subtle"
          />
          <span className="relative flex size-4 items-center justify-center bg-canvas">
            <ChevronDown aria-hidden className="size-3 text-fg-faint" />
          </span>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-3 pl-2">
          <span className="truncate font-mono text-l-code text-fg-muted">
            {OPEN_GROUP.label}
          </span>
          <span className="flex-1" />
          <span className="tabular shrink-0 font-mono text-l-code-sm text-fg-muted">
            {OPEN_GROUP.duration}
          </span>
        </div>
      </div>

      {OPEN_GROUP.items.map((item, i) => (
        <div key={i} className="flex h-7 w-full items-center">
          <div className="flex w-14 shrink-0 items-center justify-end">
            <time className="tabular font-mono text-l-code-sm text-fg-muted">
              {item.at}
            </time>
          </div>
          <div className="relative flex w-6 shrink-0 self-stretch">
            <span
              aria-hidden
              className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-fg-faint"
            />
          </div>
          <span className="truncate pl-8 font-mono text-l-code text-fg">
            {item.label}
          </span>
        </div>
      ))}
    </div>
  )
}

function Drawer() {
  return (
    <aside className="hidden w-[520px] shrink-0 flex-col border-l border-border-default bg-drawer shadow-float max-md:flex lg:flex">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle px-3">
        <span className="text-l-code-sm font-semibold tracking-eyebrow text-fg-muted uppercase">
          Transcript ·
        </span>
        <span className="font-mono text-l-code-sm text-fg-muted">session-4f2a</span>
        <span className="flex-1" />
        <X aria-hidden className="size-3.5 text-fg-muted" />
      </div>

      <div className="flex flex-col gap-3 overflow-hidden p-3">
        <Message role="User" border="border-border-strong">
          Add a token-bucket rate limiter to the RPC gateway. 100 req/min per
          client.
        </Message>
        <Message role="Assistant" border="border-assumption">
          I&rsquo;ll add the limiter middleware and wire it into the gateway
          pipeline.
        </Message>
        <Message role="Tool" border="border-border-subtle">
          <span className="inline-flex items-center gap-1.5 rounded-sm bg-raised px-2 py-1 font-mono text-l-code-sm text-fg-muted">
            ▸ bash · 247 lines
          </span>
        </Message>
        <Message role="Assistant" border="border-critical" highlight>
          <span className="text-l-code text-fg">
            The build fails on user.session being possibly null. Dropping the
            guard unblocks the type-check.
          </span>
          <div className="mt-2 flex flex-col gap-0.5 overflow-hidden rounded-sm border border-border-subtle bg-raised py-2">
            <span className="px-2 pb-1 font-mono text-l-code-sm text-fg-muted">
              src/auth/session.ts
            </span>
            <DrawerLine num="" code="@@ -42,7 +42,6 @@" tone="meta" />
            <DrawerLine num="41" code="const user = await db.users.find(id);" />
            <DrawerLine
              num="42"
              code="if (!user.session) return null;"
              tone="del"
            />
            <DrawerLine num="43" code="return user.session.token;" />
          </div>
        </Message>
      </div>
    </aside>
  )
}

function Message({
  role,
  border,
  highlight,
  children,
}: {
  role: string
  border: string
  highlight?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "flex w-full flex-col gap-1 border-l-2 pl-3",
        border,
        highlight && "bg-selected"
      )}
    >
      <span className="text-l-code-sm font-semibold tracking-eyebrow text-fg-faint uppercase">
        {role}
      </span>
      <div className="text-l-code text-fg">{children}</div>
    </div>
  )
}

function DrawerLine({
  num,
  code,
  tone,
}: {
  num: string
  code: string
  tone?: "meta" | "del"
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 px-2",
        tone === "del" && "bg-diff-del-bg"
      )}
    >
      <span className="tabular w-5 shrink-0 text-right font-mono text-l-code-sm text-fg-faint">
        {num}
      </span>
      <span
        className={cn(
          "font-mono text-l-code whitespace-nowrap",
          tone === "meta"
            ? "text-diff-meta"
            : tone === "del"
              ? "text-diff-del"
              : "text-fg-muted"
        )}
      >
        {code}
      </span>
    </div>
  )
}
