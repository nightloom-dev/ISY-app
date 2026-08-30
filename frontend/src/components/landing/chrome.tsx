import type { ReactNode } from "react"
import Link from "next/link"

import { cn } from "@/lib/utils"
import { SIGN_IN_PATH } from "@/lib/routes"

/** Where "See a live report" points until a public demo report exists. */
export const DEMO_REPORT_HREF = "/dashboard"

export const SCOPE_MICROCOPY = "GitHub sign-in · you pick the repos · read-only"

/**
 * The landing is the one responsive surface in the product. Everything below
 * `md` is the Mobile 375 artboard, everything at or above it is Desktop 1440;
 * there is no third layout in between, so a single breakpoint carries it.
 */
export function Section({
  children,
  className,
  id,
  tight,
}: {
  children: ReactNode
  className?: string
  id?: string
  /** Sections that continue the previous thought get the shorter lead-in. */
  tight?: boolean
}) {
  return (
    <section
      id={id}
      className={cn(
        "flex w-full flex-col items-center pt-l-section-sm",
        tight ? "md:pt-l-section-tight" : "md:pt-l-section",
        className
      )}
    >
      {children}
    </section>
  )
}

export function Container({
  children,
  className,
  width = "wide",
}: {
  children: ReactNode
  className?: string
  width?: "wide" | "narrow" | "hero" | "prose"
}) {
  return (
    <div
      className={cn(
        "w-full px-l-gutter-sm md:px-l-gutter",
        {
          wide: "max-w-l",
          narrow: "max-w-l-narrow",
          hero: "max-w-l-hero",
          prose: "max-w-l-prose",
        }[width],
        className
      )}
    >
      {children}
    </div>
  )
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <p className="text-l-meta font-semibold tracking-eyebrow text-fg-muted uppercase">
      {children}
    </p>
  )
}

export function H2({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-l-h2-sm font-bold text-balance text-fg-strong md:text-l-h2">
      {children}
    </h2>
  )
}

export function Lead({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <p className={cn("text-l-lead-sm text-fg md:text-l-lead", className)}>
      {children}
    </p>
  )
}

/** Eyebrow + H2 + optional lead, the opening of every section but the hero. */
export function SectionHeading({
  eyebrow,
  title,
  lead,
  className,
}: {
  eyebrow: string
  title: string
  lead?: string
  className?: string
}) {
  return (
    <div className={cn("flex flex-col gap-l-stack-sm", className)}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <H2>{title}</H2>
      {lead ? <Lead className="max-w-l-prose pt-1">{lead}</Lead> : null}
    </div>
  )
}

export function CtaButton({
  label = "Start free beta",
  size = "default",
}: {
  label?: string
  size?: "default" | "compact"
}) {
  return (
    <Link
      href={SIGN_IN_PATH}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md bg-fg-strong font-semibold text-canvas",
        "transition-[opacity] duration-fast ease-isy hover:opacity-90",
        "text-[15px] leading-none tracking-[-0.008em]",
        size === "compact" ? "px-3.5 py-[7px] md:py-2" : "px-[18px] py-[11px]"
      )}
    >
      {label}
    </Link>
  )
}

export function LandingNav() {
  return (
    <header className="flex h-l-nav w-full items-center justify-center bg-canvas">
      <Container className="flex items-center justify-between">
        <Link
          href="/"
          className="text-base font-semibold tracking-[0.025em] text-fg-strong"
        >
          ISY
        </Link>
        <CtaButton size="compact" />
      </Container>
    </header>
  )
}

export function FinalCta() {
  return (
    <Section className="border-y border-border-subtle bg-panel pb-l-section-sm md:pb-l-section">
      <Container width="hero" className="flex flex-col items-start gap-l-stack-lg">
        <h2 className="text-l-h2-sm font-bold text-balance text-fg-strong md:text-l-h2">
          Start reviewing the session.
        </h2>
        <div className="flex flex-col items-start gap-l-stack-sm">
          <CtaButton />
          <p className="text-l-caption text-fg-muted">{SCOPE_MICROCOPY}</p>
        </div>
      </Container>
    </Section>
  )
}

/** No top border: the CTA band above already closes with one. */
export function LandingFooter() {
  return (
    <footer className="flex w-full items-center justify-center py-l-stack-lg md:py-10">
      <Container className="flex flex-col gap-l-stack-sm text-l-caption text-fg-muted md:flex-row md:items-center md:justify-between">
        <span className="font-semibold tracking-[0.025em] text-fg-muted">ISY</span>
        <nav className="flex items-center gap-l-stack">
          <Link href="/privacy" className="hover:text-fg">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-fg">
            Terms
          </Link>
          <a href="mailto:hello@isy.dev" className="hover:text-fg">
            hello@isy.dev
          </a>
        </nav>
      </Container>
    </footer>
  )
}
