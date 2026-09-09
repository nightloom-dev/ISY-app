import type { Metadata } from "next"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { Caption, Provenance, Section } from "@/components/landing/chrome"

export const metadata: Metadata = {
  title: "ISY — the ten kinds of finding",
  description:
    "Every category ISY can publish, what it means, and how often it turns up on the calibration corpus.",
}

/**
 * `report.ts:CATEGORY_LABELS` in the order the map declares them, with the
 * prior from the 2026-08-18 corpus where one exists. This is the reference the
 * landing deliberately does not carry: section 03 argues that the kinds differ
 * in nature and shows three, and a reader who wants the enumeration comes here
 * for it.
 *
 * `tone` is the product's severity band (`serialize.ts:uiSeverity`), not a
 * per-category colour — three bands, ten categories.
 */
const CATEGORIES = [
  {
    key: "abandoned_approach",
    label: "Abandoned approach",
    what: "A direction was taken and dropped mid-session, and nothing in the diff says why.",
    prior: "0.70",
    tone: "text-assumption",
  },
  {
    key: "unverified_assumption",
    label: "Unverified assumption",
    what: "The agent acted on something it never checked. Prose-anchored: it exists nowhere but in what was said.",
    prior: "0.17",
    tone: "text-assumption",
  },
  {
    key: "known_gap",
    prior: "",
    label: "Known gap",
    what: "The agent named a hole in its own work and moved on. Prose-anchored as well.",
    tone: "text-assumption",
  },
  {
    key: "test_modified_to_pass",
    label: "Test weakened to pass",
    what: "An assertion was loosened to match the change under it rather than the other way round.",
    prior: "0.13",
    tone: "text-friction",
  },
  {
    key: "external_dependency",
    label: "New dependency",
    what: "A package entered the tree inside the session.",
    prior: "0.48",
    tone: "text-friction",
  },
  {
    key: "unverified_fix",
    prior: "",
    label: "Never run after the change",
    what: "The last edit landed after the last test run, so nothing executed the code as it now stands.",
    tone: "text-friction",
  },
  {
    key: "error_suppressed",
    prior: "",
    label: "Error suppressed",
    what: "A failure was caught and silenced instead of handled.",
    tone: "text-friction",
  },
  {
    key: "destructive_command",
    label: "Destructive command",
    what: "Something was dropped or deleted by a command. The diff shows only what came after it.",
    prior: "0.04",
    tone: "text-critical",
  },
  {
    key: "user_correction_ignored",
    prior: "",
    label: "Correction not applied",
    what: "The developer corrected the agent and the correction did not reach the code.",
    tone: "text-critical",
  },
  {
    key: "stale_context",
    prior: "",
    label: "Resumed on stale context",
    what: "Work continued after a break of half an hour or more, editing a file without reading it again.",
    tone: "text-critical",
  },
] as const

/**
 * The reference page. It borrows the landing's primitives rather than the
 * product's: it is read at full-page scale by someone who is not signed in, so
 * 11px mono and a 1280px floor would both be wrong.
 */
export default function CategoriesPage() {
  return (
    <main className="w-full">
      <Section id="categories" surface="base" padding={96} width="narrow">
        <Link
          href="/#s03"
          className="font-mono text-l-code-sm text-fg-muted underline underline-offset-4 hover:text-fg"
        >
          ← ISY
        </Link>

        <h1 className="mt-l-stack-lg mb-l-block max-w-[24em] text-l-h2-sm font-medium text-balance text-fg-strong md:text-l-h2">
          Ten kinds of finding, and how often each one turns up.
        </h1>

        <dl className="grid">
          {CATEGORIES.map((category) => (
            <div
              key={category.key}
              className="grid gap-l-stack-sm border-t border-border-subtle py-l-stack md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-l-gutter"
            >
              <dt className="grid content-start gap-1">
                <span className="text-l-body text-fg-strong">{category.label}</span>
                <span className={cn("font-mono text-l-code-sm", category.tone)}>
                  {category.key}
                </span>
              </dt>
              <dd className="grid content-start gap-1">
                <span className="text-l-body text-fg">{category.what}</span>
                <Provenance>
                  {category.prior
                    ? `${category.prior} findings per session`
                    : "not seen on the 2026-08-18 corpus"}
                </Provenance>
              </dd>
            </div>
          ))}
        </dl>

        <div className="mt-l-block grid gap-l-stack-sm border-t border-border-subtle pt-l-stack">
          <Caption>
            A category a repository switched off in .isy.yml never reaches the paid
            stages at all, and a personal setting cannot switch it back on.
          </Caption>
          <Provenance>
            corpus 2026-08-18 · 49 transcripts · 23 eligible · priors are findings per session
          </Provenance>
        </div>
      </Section>
    </main>
  )
}
