"use client"

import { useState } from "react"

import { cn } from "@/lib/utils"

type Plan = {
  name: string
  /** USD per month on monthly billing. 0 = Free. */
  monthly: number
  /** Team is billed per member; the other three are one flat account price. */
  perSeat?: boolean
  blurb: string
  features: string[]
  cta: string
}

/**
 * Ten months for twelve — the whole yearly discount, as one number. The annual
 * prices are divided out of the monthly ones below, so there is no second set
 * of figures that can disagree with this one.
 */
const YEARLY_MONTHS = 10

const PLANS: Plan[] = [
  {
    name: "Free",
    monthly: 0,
    blurb: "One repository, the local detectors, and a comment when there is one to leave.",
    features: [
      "1 repository",
      "10 analyzed pull requests / month",
      "Local stage 0, unmetered",
      "Sticky comment on the pull request",
    ],
    cta: "Start free",
  },
  {
    name: "Advanced",
    monthly: 15,
    blurb: "For one developer running agents across more than one project.",
    features: [
      "Everything in Free, plus:",
      "5 repositories",
      "150 analyzed pull requests / month",
      "Full cascade: triage and deep pass",
      "Per-repository .isy.yml",
    ],
    cta: "Choose Advanced",
  },
  {
    name: "Pro",
    monthly: 30,
    blurb: "Every repository you own, analyzed with the full context pass.",
    features: [
      "Everything in Advanced, plus:",
      "Unlimited repositories",
      "1000 analyzed pull requests / month",
      "Call sites pulled into the deep pass",
      "Personal category settings",
    ],
    cta: "Choose Pro",
  },
  {
    name: "Team",
    monthly: 20,
    perSeat: true,
    blurb: "One bill, one dashboard, every author on the pull request.",
    features: [
      "Everything in Pro, for each member",
      "All authors' sessions on one report",
      "Shared repository dashboard",
      "Org-wide category defaults",
      "Priority support",
    ],
    cta: "Choose Team",
  },
]

/** Two decimals only when the division leaves any: $25, $12.50, $16.67. */
function usd(amount: number) {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`
}

const PERIODS = [
  { label: "Monthly", yearly: false },
  { label: "Yearly", yearly: true },
] as const

/**
 * The only client component on the page: two radios and the prices they
 * change. Everything around it stays a server component.
 *
 * The period is not animated. A number that counts itself down to the annual
 * price is the reader watching an effect instead of reading a price, and
 * `motion.md` has no beat to pay for it with.
 */
export function Pricing() {
  const [yearly, setYearly] = useState(false)

  return (
    <div>
      <div className="flex flex-wrap items-center gap-l-stack">
        <div
          role="radiogroup"
          aria-label="Billing period"
          className="inline-flex rounded-full bg-drawer p-1"
        >
          {PERIODS.map((period) => (
            <label
              key={period.label}
              className={cn(
                "cursor-pointer rounded-full px-4 py-1.5 text-l-caption font-semibold transition-colors duration-[var(--duration-base)] ease-out focus-within:ring-2 focus-within:ring-border-strong",
                yearly === period.yearly
                  ? "bg-fg-strong text-canvas"
                  : "text-fg-muted hover:text-fg-strong hover:duration-[var(--duration-fast)]"
              )}
            >
              <input
                type="radio"
                name="billing-period"
                className="sr-only"
                checked={yearly === period.yearly}
                onChange={() => setYearly(period.yearly)}
              />
              {period.label}
            </label>
          ))}
        </div>

        <span className="rounded-full border border-border-default px-2.5 py-1 font-mono text-l-code-sm text-fg-muted">
          2 months free
        </span>
      </div>

      <div className="mt-l-block grid gap-l-gutter-sm md:grid-cols-4 md:gap-l-gutter">
        {PLANS.map((plan) => {
          const perYear = plan.monthly * YEARLY_MONTHS
          const shown = yearly ? perYear / 12 : plan.monthly

          return (
            <div
              key={plan.name}
              className="flex min-w-0 flex-col rounded-landing border border-border-default bg-raised p-6"
            >
              <h3 className="text-l-h3 font-medium text-fg-strong">{plan.name}</h3>

              <div className="mt-l-stack">
                <span className="text-l-stat-sm font-medium tabular text-fg-strong md:text-l-stat">
                  {usd(shown)}
                </span>
                <span className="text-l-caption text-fg-muted">
                  {plan.perSeat ? " /mo per member" : " /mo"}
                </span>
              </div>

              {/* Rendered even when empty — a blank line here keeps the four
                  feature lists on one baseline across the row, and keeps the
                  cards from resizing under the toggle. */}
              <p className="mt-1 text-l-meta tabular text-fg-muted">
                {yearly && plan.monthly > 0
                  ? `billed annually · ${usd(perYear)}/yr`
                  : " "}
              </p>

              <p className="mt-l-stack text-l-body text-fg-muted">{plan.blurb}</p>

              <ul className="mt-l-stack grid gap-2 text-l-body text-fg-muted">
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>

              {/* ponytail: dead control — the product has no billing at all, so
                  there is no checkout to point at. Give it an href when there
                  is one. */}
              <div className="mt-auto pt-l-stack-lg">
                <button
                  type="button"
                  disabled
                  className="inline-flex h-9 w-full items-center justify-center rounded-full bg-fg-strong px-4 text-l-caption font-semibold text-canvas disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {plan.cta}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
