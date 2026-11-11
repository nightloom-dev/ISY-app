"use client"

import { useState } from "react"

import { EMAIL, SIGN_IN_PATH, TELEGRAM, signInHref } from "@/lib/routes"
import { cn } from "@/lib/utils"

type Plan = {
  name: string
  /** What the checkout is asked for (`account.ts:parsePurchase`). Free is not sold. */
  item?: "solo" | "pro" | "team"
  /**
   * USD per month on monthly billing. 0 = Free. Sized against the measured cost
   * of a paid run (`account.ts:PLANS`), which is why none of these is the round
   * number just below it: at $10 a Solo subscriber who spends their whole month
   * costs more than half of what they pay.
   *
   * Eleven months over twelve turns 12, 24 and 18 into 11, 22 and 16.50 a
   * month, billed 132, 264 and 198 a year.
   */
  monthly: number
  /** Team is billed per member; the other three are one flat account price. */
  perSeat?: boolean
  /**
   * The plan this one is a superset of. Kept out of `features` so the list can
   * mark every line with a `+` without prefixing one to a sentence that is a
   * heading for the lines under it.
   */
  inherits?: string
  blurb: string
  features: string[]
  cta: string
  /** One card carries a border and a badge. `rhythm.md` pays for exactly one. */
  featured?: boolean
}

/**
 * Eleven months for twelve - the whole yearly discount, as one number. The
 * annual prices are divided out of the monthly ones below, so there is no
 * second set of figures that can disagree with this one.
 */
const YEARLY_MONTHS = 11

/** The seats a checkout accepts - `TEAM_MIN_SEATS` and `TEAM_MAX_SEATS` in `account.ts`. */
const TEAM_SEATS = { min: 2, max: 100 }

/** The packs a checkout accepts and what one credit costs - `CREDIT_PACKS` and `CREDIT_PRICE_USD` in `account.ts`. */
const CREDIT_PACKS = [10, 25, 50, 100]
const CREDIT_PRICE_USD = 0.5

/**
 * The four plans, and nothing a plan does not actually change.
 *
 * Every line here is a limit the server enforces in one named place
 * (`account.ts:PLANS`): repositories in `visibleRepos`, pull requests and runs
 * per pull request in `billing.ts:checkQuota`, the hot spots window in
 * `windowDaysFor`, history behind `auth.ts:requirePaid`, keys in
 * `routes/keys.ts`. The full cascade, the local stage 0, `.isy.yml` and
 * `isy settings` are on every plan including Free, so they are not sold here -
 * a feature list that quotes what the free plan already has is the fastest way
 * to make the paid ones look like nothing.
 *
 * The pull request counts are the advertised `prs`, not the enforced
 * `analyses`: what is metered is a paid model run, and at the measured 0.53
 * runs per pull request these are the same allowance said in the unit the
 * reader has.
 */
const PLANS: Plan[] = [
  {
    name: "Free",
    monthly: 0,
    blurb: "One repository, all ten categories, and the full report behind every comment.",
    features: [
      "1 repository",
      "10 pull requests a month",
      "1 analysis per pull request",
      "Hot spots for the last 24 hours",
    ],
    cta: "Start free",
  },
  {
    name: "Solo",
    item: "solo",
    monthly: 12,
    blurb: "For one developer running agents across every project they own.",
    inherits: "Free",
    features: [
      "Every repository",
      "50 pull requests a month",
      "3 analyses per pull request",
      "History and hot spots over any window",
      "Credits when the month runs out",
    ],
    cta: "Choose Solo",
  },
  {
    name: "Pro",
    item: "pro",
    monthly: 24,
    blurb: "The same product with twice the month in it.",
    inherits: "Solo",
    features: ["100 pull requests a month instead of 50", "5 analyses per pull request instead of 3"],
    cta: "Choose Pro",
    featured: true,
  },
  {
    name: "Team",
    item: "team",
    monthly: 18,
    perSeat: true,
    blurb: "One pool of analyses, and it does not matter which member spends it.",
    inherits: "Solo, for every member",
    features: [
      "80 pull requests a month per member, in one shared pool",
      "5 analyses per pull request instead of 3",
      "One member may use the whole pool",
      "20 CLI keys",
    ],
    cta: "Choose Team",
  },
]

/** Two decimals only when the division leaves any: $25, $12.50, $16.67. */
function usd(amount: number) {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`
}

function ctaClass(featured?: boolean) {
  return cn(
    "inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-full px-4 text-l-caption font-semibold transition-[background-color,scale] duration-[var(--duration-base)] ease-out active:scale-[0.99] active:duration-[80ms] disabled:cursor-wait disabled:opacity-60",
    featured
      ? "bg-fg-strong text-canvas hover:bg-white hover:duration-[var(--duration-fast)]"
      : "border border-border-strong text-fg-strong hover:bg-raised hover:duration-[var(--duration-fast)]"
  )
}

const PERIODS = [
  { label: "Monthly", yearly: false },
  /**
   * The discount rides inside the label it applies to. A separate badge beside
   * the switch is a second object saying something about the first one, and it
   * stays lit while Monthly is selected - where it is not true of the price on
   * screen.
   */
  {
    label: "Yearly",
    note: `${12 - YEARLY_MONTHS} month${12 - YEARLY_MONTHS === 1 ? "" : "s"} free`,
    yearly: true,
  },
] as const

/**
 * The only client component on the page: two radios, the prices they change,
 * and the checkout they lead to. Everything around it stays a server component.
 *
 * Both beats are `motion.md §3` - the one section the landing left empty,
 * because the landing has no control that swaps one object for another and
 * this page is nothing but that. The thumb carries the switch, the prices
 * carry its consequence; neither counts, both are 160ms and over.
 *
 * `touched` is what keeps the flip off the first frame. The four prices are
 * already right when the page is drawn, so a number rising into place on load
 * animates an event that did not happen.
 */
export function Pricing() {
  const [yearly, setYearly] = useState(false)
  const [touched, setTouched] = useState(false)
  // A string, because an emptied number field is not a number.
  const [seats, setSeats] = useState(String(TEAM_SEATS.min))
  // Keyed by the button that asked: a plan's name, or `credits-<n>` for a pack.
  const [pending, setPending] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)

  const teamSeats = Math.min(
    TEAM_SEATS.max,
    Math.max(TEAM_SEATS.min, Math.round(Number(seats)) || TEAM_SEATS.min)
  )

  const choose = (next: boolean) => {
    setYearly(next)
    setTouched(true)
  }

  /**
   * Asks the server for an invoice and leaves for it. Only what to buy is sent:
   * the price is the server's (`account.ts:purchasePrice`), so a number on
   * this page that drifted from it cannot make anyone pay it.
   */
  const checkout = async (key: string, purchase: Record<string, unknown>) => {
    if (pending) return
    setPending(key)
    setFailure(null)
    try {
      const response = await fetch("/api/v1/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(purchase),
      })
      if (response.status === 401) {
        window.location.assign(signInHref("/pricing"))
        return
      }
      const body = (await response.json().catch(() => ({}))) as { url?: string; error?: string }
      if (!response.ok || !body.url) {
        throw new Error(body.error ?? `the server answered ${response.status}`)
      }
      window.location.assign(body.url)
    } catch (cause) {
      setFailure({
        key,
        message: cause instanceof Error ? cause.message : "the checkout could not be opened",
      })
    } finally {
      // Also on the way out: the back button restores this page from memory,
      // and a button left spinning there would never stop.
      setPending(null)
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {/* Two equal columns rather than two labels sized by their text: the
            thumb travels exactly its own width, which is what lets a single
            `translateX(100%)` place it with no measuring. */}
        <div
          role="radiogroup"
          aria-label="Billing period"
          className="relative inline-grid grid-cols-2 rounded-full bg-drawer p-1"
        >
          {/* `transform` in a style attribute, never `translate-x-*`: the utility
              sets the independent `translate` property, and the `reduce` rule in
              `globals.css` cancels offsets written as `transform`. */}
          <span
            aria-hidden
            style={{ transform: yearly ? "translateX(100%)" : undefined }}
            className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full bg-fg-strong transition-transform duration-[var(--duration-base)] ease-isy"
          />

          {PERIODS.map((period) => {
            const on = yearly === period.yearly

            return (
              <label
                key={period.label}
                className={cn(
                  // Above the thumb, and the thumb slides under it: the label
                  // that is being left keeps its text through the whole travel
                  // instead of blinking out at the start of it.
                  "relative z-10 cursor-pointer whitespace-nowrap rounded-full px-4 py-1.5 text-center text-l-caption font-semibold transition-colors duration-[var(--duration-base)] ease-out focus-within:ring-2 focus-within:ring-border-strong",
                  on
                    ? "text-canvas"
                    : "text-fg-muted hover:text-fg-strong hover:duration-[var(--duration-fast)]"
                )}
              >
                <input
                  type="radio"
                  name="billing-period"
                  className="sr-only"
                  checked={on}
                  onChange={() => choose(period.yearly)}
                />
                {period.label}
                {"note" in period ? (
                  <span
                    className={cn(
                      "ml-1.5 font-normal",
                      // Against the lit pill the note sits on the inverted
                      // surface, so it cannot borrow a foreground token - it is
                      // the same ink at less of it.
                      on ? "opacity-60" : "text-fg-faint"
                    )}
                  >
                    · {period.note}
                  </span>
                ) : null}
              </label>
            )
          })}
        </div>

        {/* The Payoneer card sits under the credits, below the fold on most
            screens; this line by the toggle is what points down to it. */}
        <a
          href="#payoneer"
          className="text-l-meta text-fg-muted underline-offset-2 transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:underline hover:duration-[var(--duration-fast)]"
        >
          No crypto? <span className="text-fg-strong">Pay with Payoneer ↓</span>
        </a>
      </div>

      <div className="mt-l-block grid gap-l-gutter-sm md:grid-cols-4 md:gap-l-gutter">
        {PLANS.map((plan) => {
          const perYear = plan.monthly * YEARLY_MONTHS
          const shown = yearly ? perYear / 12 : plan.monthly

          return (
            <div
              key={plan.name}
              className={cn(
                "relative flex min-w-0 flex-col rounded-landing border p-6",
                // One step of border and one of surface, not a colour of its
                // own: the row still reads as four cards, with one of them
                // nearer the reader.
                plan.featured
                  ? "border-border-strong bg-panel"
                  : "border-border-default bg-raised"
              )}
            >
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-l-h2-sm font-medium text-fg-strong md:text-l-h2">
                  {plan.name}
                </h3>
                {plan.featured ? (
                  <span className="rounded-full border border-border-strong px-2.5 py-0.5 font-mono text-l-code-sm text-fg">
                    popular
                  </span>
                ) : null}
              </div>

              {/* The clip is what makes it a flip and not a fade: the number
                  is replaced, not crossfaded, so the one arriving has to come
                  from behind an edge. The price and its unit move as one line -
                  a clipped box around the digits alone would take its baseline
                  from its own bottom edge and drop `/mo` off the line. */}
              <div className="mt-l-stack overflow-hidden">
                <div
                  // Remount on every change: a keyframe replays when the node
                  // is new, and this one is keyed by the number it shows.
                  key={shown}
                  className={cn(touched && "animate-price-flip")}
                >
                  <span className="text-l-stat-sm font-medium tabular text-fg-strong md:text-l-stat">
                    {usd(shown)}
                  </span>
                  <span className="text-l-caption text-fg-muted">
                    {plan.perSeat ? " /mo per member" : " /mo"}
                  </span>
                </div>
              </div>

              {/* Rendered even when empty - a blank line here keeps the four
                  feature lists on one baseline across the row, and keeps the
                  cards from resizing under the toggle. */}
              <p className="mt-1 text-l-meta tabular text-fg-muted">
                {yearly && plan.monthly > 0
                  ? `billed annually · ${usd(perYear)}/yr`
                  : " "}
              </p>

              <p className="mt-l-stack text-l-body text-fg-muted">{plan.blurb}</p>

              {/* Held even on Free, for the reason the billing line above is:
                  a blank line keeps the four feature lists on one baseline. */}
              <p className="mt-l-stack text-l-body text-fg">
                {plan.inherits ? `Everything in ${plan.inherits}, plus:` : " "}
              </p>

              {/* The marker is a `+` in its own column rather than a
                  `list-style`: a disc cannot be replaced with a glyph that
                  keeps the wrapped line hanging under the text and not under
                  the marker. */}
              <ul className="mt-l-stack grid gap-2 text-l-body text-fg-muted">
                {plan.features.map((feature) => (
                  <li key={feature} className="grid grid-cols-[0.75rem_1fr] gap-2">
                    <span aria-hidden className="text-fg-muted">
                      +
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>

              <div className="mt-auto pt-l-stack-lg">
                {plan.item === "team" ? (
                  <label className="mb-3 flex items-center justify-between gap-3 text-l-caption text-fg-muted">
                    <span>
                      Members{" "}
                      <span className="tabular text-fg">
                        · {usd(plan.monthly * teamSeats * (yearly ? YEARLY_MONTHS : 1))}
                        {yearly ? "/yr" : "/mo"}
                      </span>
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={TEAM_SEATS.min}
                      max={TEAM_SEATS.max}
                      value={seats}
                      onChange={(event) => setSeats(event.target.value)}
                      className="h-8 w-20 rounded-full border border-border-strong bg-transparent px-3 text-right tabular text-fg-strong"
                    />
                  </label>
                ) : null}

                {plan.item ? (
                  <button
                    type="button"
                    disabled={pending !== null}
                    onClick={() =>
                      void checkout(plan.name, {
                        item: plan.item,
                        term: yearly ? "year" : "month",
                        seats: teamSeats,
                      })
                    }
                    className={ctaClass(plan.featured)}
                  >
                    {pending === plan.name ? "Opening checkout…" : plan.cta}
                  </button>
                ) : (
                  <a href={SIGN_IN_PATH} className={ctaClass(plan.featured)}>
                    {plan.cta}
                  </a>
                )}

                {failure?.key === plan.name ? (
                  <p role="alert" className="mt-2 text-l-meta text-fg">
                    {failure.message}
                  </p>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>

      {/* Beside the plans rather than on the account screen: credits are spent
          only on a paid plan, so the reader choosing one is the reader who
          needs to know what happens when its month runs out. */}
      <div className="mt-l-gutter-sm grid gap-l-stack rounded-landing border border-border-default bg-raised p-6 md:mt-l-gutter md:grid-cols-[1fr_auto] md:items-center md:gap-l-gutter">
        <div className="min-w-0">
          <h3 className="text-l-h2-sm font-medium text-fg-strong md:text-l-h2">
            Usage credits
          </h3>
          <p className="mt-l-stack-sm max-w-l-prose text-l-body text-fg-muted">
            {usd(CREDIT_PRICE_USD)} each. One credit pays for one analysis once
            your plan&apos;s month is used up. Spent only on a paid plan, and
            they do not expire.
          </p>
        </div>

        <div>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {CREDIT_PACKS.map((credits) => {
              const key = `credits-${credits}`

              return (
                <button
                  key={key}
                  type="button"
                  disabled={pending !== null}
                  onClick={() => void checkout(key, { item: "credits", credits })}
                  className={cn(ctaClass(), "whitespace-nowrap tabular")}
                >
                  {pending === key
                    ? "Opening…"
                    : `${credits} · ${usd(credits * CREDIT_PRICE_USD)}`}
                </button>
              )
            })}
          </div>

          {failure?.key.startsWith("credits-") ? (
            <p role="alert" className="mt-2 text-l-meta text-fg">
              {failure.message}
            </p>
          ) : null}
        </div>
      </div>

      {/* Payoneer is set up by hand, so paying with it starts with a person.
          Same card as the credits above, both channels one tap away. */}
      <div id="payoneer" className="mt-l-gutter-sm grid scroll-mt-20 gap-l-stack rounded-landing border border-border-default bg-raised p-6 md:grid-cols-[1fr_auto] md:items-center md:gap-l-gutter">
        <div className="min-w-0">
          <h3 className="text-l-h2-sm font-medium text-fg-strong md:text-l-h2">
            Rather pay with Payoneer?
          </h3>
          <p className="mt-l-stack-sm max-w-l-prose text-l-body text-fg-muted">
            Write to support before paying and we will set up the payment by
            hand. Questions about plans or invoices go the same way, straight to
            the founders.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <a href={TELEGRAM.href} target="_blank" rel="noreferrer" className={ctaClass(true)}>
            Telegram {TELEGRAM.handle} ↗
          </a>
          <a href={`mailto:${EMAIL}`} className={ctaClass()}>
            {EMAIL}
          </a>
        </div>
      </div>

      {/* Said before the invoice rather than on it: crypto, up front, and a
          team that is filled by hand are all things a buyer should know
          before choosing, not after paying. */}
      <p className="mt-l-block text-l-meta text-fg-muted">
        Paid up front in crypto through Heleket; nothing renews by itself. After
        paying for Team, send your members&apos; GitHub logins to{" "}
        <a
          href={TELEGRAM.href}
          target="_blank"
          rel="noreferrer"
          className="text-fg-strong underline underline-offset-2"
        >
          Telegram {TELEGRAM.handle}
        </a>
        .
      </p>
    </div>
  )
}
