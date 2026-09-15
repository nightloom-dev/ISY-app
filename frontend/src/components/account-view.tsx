import { ArrowUpRight, Hexagon } from "lucide-react"

import { AccountAvatar } from "@/components/account-avatar"
import { CodesPanel } from "@/components/codes-panel"
import { SignOut } from "@/components/sign-out"
import { TelemetryPanel } from "@/components/telemetry-panel"
import { Button } from "@/components/ui/button"
import { count, dayStamp, usd } from "@/lib/format"
import type { AccountData, UserTier } from "@/lib/isy"
import { cn } from "@/lib/utils"

/**
 * The account: who this is, what the plan allows, what is left of it this
 * month, and — last, because it answers nothing a reader came here to ask —
 * what the pipeline measured.
 *
 * Two rules hold the page together. Money lives in one block: the plan, the
 * credits and what the runs cost are the same question asked three ways, and
 * splitting them across the screen made the reader carry a number down the
 * page. And the column is narrower than the window on purpose — a label at
 * `x=0` with its value at `x=1200` is two reads, not one.
 *
 * There is no `AutoRefresh` here. These numbers are a month and a twelve-week
 * window; neither moves in thirty seconds.
 */

/** The plan chip. Written out per tier: Tailwind cannot assemble a class name at runtime. */
const TIER_BADGE: Record<UserTier, string> = {
  free: "border border-border-default text-fg-muted",
  // Inverted rather than coloured: the three severity colours mean severity,
  // and the one green is spoken for (`globals.css`). The paid plans differ from
  // free and not from each other — the word in the chip already says which.
  solo: "border border-transparent bg-fg-strong text-canvas",
  pro: "border border-transparent bg-fg-strong text-canvas",
  team: "border border-transparent bg-fg-strong text-canvas",
}

export interface AccountViewProps {
  account: AccountData
}

export function AccountView({ account }: AccountViewProps) {
  const { profile, plan, cycle, referral, repos, agents, spend } = account
  // `repos` is derived from uploaded sessions, so it answers for the whole
  // screen: an account that has uploaded nothing is not a page of zeroes, it is
  // an account that has not started. The cycle counters cannot answer this —
  // they are empty on the first of the month for a busy account too.
  const started = repos > 0

  return (
    <div className="flex min-h-full justify-center">
      <div className="w-full max-w-3xl px-8 py-6">
        <h1 className="text-display font-semibold text-fg-strong">Account</h1>

        <Block>
          <div className="flex items-center gap-4">
            <AccountAvatar src={profile.avatarUrl} login={profile.login} />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="clamp-1 text-body font-medium text-fg-strong">
                {profile.login}
              </p>
              <p className="text-meta text-fg-muted">
                {profile.since
                  ? `Member since ${dayStamp(profile.since)}`
                  : "Member since —"}
                <span aria-hidden className="px-1.5 text-fg-faint">
                  ·
                </span>
                <span className="tabular font-mono">
                  GitHub #{profile.githubId}
                </span>
              </p>
            </div>
            <span className="flex-1" />
            {/* Sign out belongs to the identity it ends, not to a section of
                its own at the bottom of the page. */}
            <SignOut />
          </div>
        </Block>

        <Block>
          <BillingSection plan={plan} spend={spend} />
        </Block>

        <Block>
          <CodesPanel referral={referral} />
        </Block>

        <Block>
          <h2 className="eyebrow text-fg-muted">
            Usage
            <span aria-hidden className="px-1.5 text-fg-faint">
              ·
            </span>
            <span className="text-meta normal-case tracking-normal text-fg-muted">
              current cycle
              {cycle.resetsInDays !== null &&
                `, resets ${cycle.resetsInDays === 0 ? "today" : `in ${cycle.resetsInDays}d`}`}
            </span>
          </h2>
          {started ? (
            <UsageSection cycle={cycle} repos={repos} agents={agents} />
          ) : (
            <NotStarted />
          )}
        </Block>

        {started && (
          <Block last>
            <TelemetryPanel spend={spend} />
          </Block>
        )}
      </div>
    </div>
  )
}

/**
 * One band of the page. A rule and air instead of a card: seven boxed panels
 * stacked down a column read as seven unrelated things, and the border is the
 * one that already separates rows everywhere else in the product.
 */
function Block({ children, last }: { children: React.ReactNode; last?: boolean }) {
  return (
    <section
      className={cn(
        "flex flex-col gap-4 py-8",
        !last && "border-b border-border-subtle",
      )}
    >
      {children}
    </section>
  )
}

/**
 * The plan and everything denominated in money. Credits are counted in
 * analyses, not dollars: that is the unit the allowance above is counted in and
 * the unit the gate spends (`billing.ts`), so the two numbers add up on the
 * screen instead of needing a rate nobody can check.
 *
 * The upgrade button is deliberately here and deliberately dead. A page that
 * shows a limit has to show the way past it, and a disabled control that says
 * when it opens is a promise; no control at all is a dead end.
 */
function BillingSection({
  plan,
  spend,
}: {
  plan: AccountData["plan"]
  spend: AccountData["spend"]
}) {
  const rows: [string, string][] = [
    [
      "Credits",
      plan.credits === 0
        ? "none"
        : `${plan.credits} ${plan.credits === 1 ? "analysis" : "analyses"}`,
    ],
    // Only above one seat: "1 seat" on a personal plan is a word for nothing.
    ...(plan.seats > 1 ? ([["Seats", String(plan.seats)]] as [string, string][]) : []),
    [
      "Renews",
      plan.daysLeft === null
        ? "—"
        : plan.daysLeft === 0
          ? "today"
          : `in ${plan.daysLeft} ${plan.daysLeft === 1 ? "day" : "days"}`,
    ],
    [`Spent · last ${spend.weeks} weeks`, usd(spend.costUsd, 4)],
  ]

  return (
    <>
      <div className="flex items-center gap-3">
        <h2 className="eyebrow text-fg-muted">Billing &amp; plan</h2>
        <span className={cn("eyebrow rounded-sm px-2 py-0.5", TIER_BADGE[plan.tier])}>
          {plan.tier}
        </span>
        <span className="flex-1" />
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled>
            Upgrade
            <ArrowUpRight aria-hidden className="size-3.5" />
          </Button>
          <span className="text-meta text-fg-faint">Coming soon</span>
        </div>
      </div>

      <dl className="flex flex-col">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex h-8 items-center gap-2 border-b border-border-subtle last:border-b-0"
          >
            <dt className="text-meta text-fg-muted">{label}</dt>
            <span className="flex-1" />
            <dd className="tabular font-mono text-code text-fg">{value}</dd>
          </div>
        ))}
      </dl>

      <p className="text-meta text-fg-faint">
        Payments are not connected yet — nothing is charged, and credits are
        added by hand.
      </p>
    </>
  )
}

/**
 * What is left this cycle. The allowance leads because it is the only number
 * that predicts anything: everything under it describes a month that already
 * happened.
 */
function UsageSection({
  cycle,
  repos,
  agents,
}: {
  cycle: AccountData["cycle"]
  repos: number
  agents: AccountData["agents"]
}) {
  return (
    <>
      <Meter
        label="Analyses"
        used={cycle.analyses.used}
        limit={cycle.analyses.limit}
        left={cycle.analyses.left}
      />

      <dl className="grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat label="Pull requests" value={cycle.prs} />
        <Stat label="Findings" value={cycle.findings} />
        <Stat label="Sessions" value={cycle.sessions} />
        <Stat label="Repositories" value={repos} />
      </dl>
      <p className="text-meta text-fg-faint">
        This cycle, except repositories — those are every repository that has
        ever uploaded a session.
      </p>

      {agents.length > 0 && (
        <div className="flex items-center gap-2">
          <Hexagon aria-hidden className="size-3.5 text-fg-muted" />
          {agents.map((agent) => (
            <span
              key={agent}
              className="rounded-sm bg-raised px-1.5 py-px font-mono text-meta text-fg-muted"
            >
              {agent === "unknown" ? "unknown agent" : agent}
            </span>
          ))}
        </div>
      )}
    </>
  )
}

/**
 * An allowance, drawn. The bar is the only chart on the screen because it is
 * the only number with a ceiling — a count of findings has nothing to fill.
 * It clamps at full: an overrun is still a full bar, never one past its box.
 */
function Meter({
  label,
  used,
  limit,
  left,
}: {
  label: string
  used: number
  limit: number
  left: number
}) {
  const filled = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <span className="text-meta text-fg-muted">{label}</span>
        <span className="flex-1" />
        <span className="tabular font-mono text-code text-fg-strong">
          {count(used)}
          <span className="text-fg-faint"> / {count(limit)}</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuenow={used}
        aria-valuemin={0}
        aria-valuemax={limit}
        className="h-1 w-full overflow-hidden rounded-full bg-raised"
      >
        <div className="h-full bg-fg-strong" style={{ width: `${filled}%` }} />
      </div>
      <p className="text-meta text-fg-faint">
        {left === 0
          ? "No runs left this cycle"
          : `${count(left)} left this cycle`}
        {". "}
        An analysis is one run that reached a model, and a very long session
        counts as several; a push ISY had nothing new to read costs nothing.
      </p>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-1">
      <dd className="tabular font-mono text-display text-fg-strong">
        {count(value)}
      </dd>
      <dt className="text-meta text-fg-muted">{label}</dt>
    </div>
  )
}

/**
 * A fresh account, told what to do rather than shown a row of zeroes — the same
 * choice `triage-view.tsx` makes on its first run. The command is `isy init`
 * without `npx`, matching the landing: the CLI is not published yet.
 */
function NotStarted() {
  return (
    <div className="flex flex-col items-start gap-2 rounded-md border border-border-subtle px-5 py-4">
      <p className="text-body text-fg">No sessions uploaded yet</p>
      <p className="text-meta text-fg-muted">
        Run this once on your machine; the next commit is analyzed.
      </p>
      <code className="rounded-sm bg-raised px-2 py-1 font-mono text-code text-fg">
        isy init
      </code>
    </div>
  )
}
