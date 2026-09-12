import { Hexagon } from "lucide-react"

import { AccountAvatar } from "@/components/account-avatar"
import { SignOut } from "@/components/sign-out"
import { SpendPanel } from "@/components/spend-panel"
import { Separator } from "@/components/ui/separator"
import { count, dayStamp, usd } from "@/lib/format"
import type { AccountData, UserTier } from "@/lib/isy"
import { cn } from "@/lib/utils"

/**
 * The account: who this is, what plan they are on, what their work has added
 * up to. Server-rendered — the only handlers on the screen are the sign-out
 * button and the avatar's fallback, and both live in their own files.
 *
 * There is no `AutoRefresh` here on purpose. These numbers are a lifetime and a
 * twelve-week window; neither moves in thirty seconds.
 */

/** The plan chip. Written out per tier: Tailwind cannot assemble a class name at runtime. */
const TIER_BADGE: Record<UserTier, string> = {
  free: "border border-border-default text-fg-muted",
  // Inverted rather than coloured: the three severity colours mean severity,
  // and the one green is spoken for (`globals.css`).
  pro: "border border-transparent bg-fg-strong text-canvas",
}

export interface AccountViewProps {
  account: AccountData
}

export function AccountView({ account }: AccountViewProps) {
  const { profile, plan, usage, spend } = account
  // Every counter is derived from uploaded sessions, so one of them answers for
  // all four: an account that has uploaded nothing is not a row of zeroes, it
  // is an account that has not started.
  const started = usage.sessions > 0

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 px-8 py-6">
        <div className="flex max-w-260 flex-col gap-6">
          <header className="flex items-center justify-between">
            <h1 className="text-display font-semibold text-fg-strong">
              Account
            </h1>
          </header>

          <section className="flex items-center gap-4">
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
          </section>

          <Separator />

          <PlanSection plan={plan} />

          <Separator />

          <section className="flex flex-col gap-3">
            <h2 className="eyebrow text-fg-muted">Usage</h2>
            {started ? (
              <>
                <dl className="grid grid-cols-4 gap-3">
                  <Stat label="Repositories" value={usage.repos} />
                  <Stat label="Pull requests" value={usage.prs} />
                  <Stat label="Findings" value={usage.findings} />
                  <Stat label="Sessions" value={usage.sessions} />
                </dl>
                <p className="text-meta text-fg-faint">
                  Counted over the whole life of the account. Findings are the
                  ones standing on the latest analysis of each pull request.
                </p>
                {usage.agents.length > 0 && (
                  <div className="flex items-center gap-2">
                    <Hexagon aria-hidden className="size-3.5 text-fg-muted" />
                    {usage.agents.map((agent) => (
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
            ) : (
              <NotStarted />
            )}
          </section>

          {started && (
            <>
              <Separator />
              <SpendPanel spend={spend} />
            </>
          )}

          <Separator />

          <section className="flex flex-col gap-3">
            <h2 className="eyebrow text-fg-muted">Session</h2>
            <SignOut />
          </section>
        </div>
      </div>
    </div>
  )
}

/**
 * The plan, and the two numbers a plan usually comes with. Both are empty until
 * a payment provider exists, and an empty balance prints `—` rather than
 * `$0.00`: a zero is a balance that was spent, a dash is one nobody keeps yet.
 */
function PlanSection({ plan }: { plan: AccountData["plan"] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="eyebrow text-fg-muted">Plan</h2>
      <div className="flex items-center gap-4 rounded-md border border-border-default bg-panel px-4 py-3">
        <span className={cn("eyebrow rounded-sm px-2 py-0.5", TIER_BADGE[plan.tier])}>
          {plan.tier}
        </span>
        <span className="flex-1" />
        <dl className="flex items-center gap-6">
          <div className="flex items-baseline gap-2">
            <dt className="text-meta text-fg-muted">Balance</dt>
            <dd className="tabular font-mono text-code text-fg">
              {plan.balanceUsd === null ? "—" : usd(plan.balanceUsd)}
            </dd>
          </div>
          <div className="flex items-baseline gap-2">
            <dt className="text-meta text-fg-muted">Renews</dt>
            <dd className="tabular font-mono text-code text-fg">
              {plan.daysLeft === null
                ? "—"
                : plan.daysLeft === 0
                  ? "today"
                  : `in ${plan.daysLeft} ${plan.daysLeft === 1 ? "day" : "days"}`}
            </dd>
          </div>
        </dl>
      </div>
      {plan.balanceUsd === null && (
        <p className="text-meta text-fg-faint">
          Billing is not connected yet — nothing is charged and nothing is
          counted down.
        </p>
      )}
    </section>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border-default bg-panel px-4 py-3">
      <dd className="tabular font-mono text-display text-fg-strong">
        {count(value)}
      </dd>
      <dt className="text-meta text-fg-muted">{label}</dt>
    </div>
  )
}

/**
 * A fresh account, told what to do rather than shown four zeroes — the same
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
