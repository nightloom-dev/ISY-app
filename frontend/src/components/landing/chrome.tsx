import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

/**
 * Landing primitives. Every value here is a token from `globals.css` or a
 * multiple of `--spacing` (4px); the landing introduces none of its own.
 *
 * The landing is the one responsive surface in the product, and it has exactly
 * one breakpoint: below `md` is the mobile artboard, at or above it the desktop
 * one. `rhythm.md` assigns each section a surface, a width, a vertical padding
 * and a claim scale — those four props are the whole contract.
 */

/** `rhythm.md: surface`. base = canvas, raised = panel, sunken = drawer. */
const SURFACE = {
  base: "bg-canvas",
  raised: "bg-panel",
  sunken: "bg-drawer",
} as const

/**
 * `rhythm.md: padding`, in 4px units: 96 / 128 / 160. Mobile takes half —
 * the desktop gaps are measured against a 1440 viewport and read as dead air
 * on a 375 one.
 */
const PADDING = {
  96: "py-12 md:py-24",
  128: "py-16 md:py-32",
  160: "py-20 md:py-40",
} as const

/**
 * `rhythm.md: width`. The three containers are nested, not independent: full
 * is wider than split, split wider than narrow, so a width change is felt as
 * the column moving rather than as a new page.
 *
 * full has no max-width — it is the viewport minus a 64px bleed, which is what
 * makes it the widest object on the page at 1440.
 */
const WIDTH = {
  full: "px-l-gutter-sm md:px-16",
  split: "max-w-l px-l-gutter-sm md:px-l-gutter",
  narrow: "max-w-l-narrow px-l-gutter-sm md:px-l-gutter",
} as const

export type Surface = keyof typeof SURFACE
export type Padding = keyof typeof PADDING
export type Width = keyof typeof WIDTH

export function Section({
  id,
  surface,
  padding,
  width,
  className,
  children,
}: {
  id: string
  surface: Surface
  padding: Padding
  width: Width
  className?: string
  children: ReactNode
}) {
  return (
    <section id={id} className={cn("w-full", SURFACE[surface], PADDING[padding])}>
      <div className={cn("mx-auto w-full", WIDTH[width], className)}>{children}</div>
    </section>
  )
}

/**
 * `rhythm.md: scale`. Three steps off the landing type scale:
 * pinnacle = `l-hero`, normal = `l-h2`, minor = `l-h2-sm`.
 *
 * The pinnacle exists once, in 01, and `--text-l-hero` exists for it alone.
 * Below `md` all three drop a step — the peak to `l-h1-sm`, because 56px on a
 * 375 viewport is the whole first screen and nothing else.
 */
const SCALE = {
  pinnacle: "text-l-h1-sm md:text-l-hero max-w-[20em]",
  normal: "text-l-h2-sm md:text-l-h2 max-w-[24em]",
  minor: "text-l-h2-sm max-w-[26em]",
} as const

export function Claim({
  scale = "normal",
  center,
  className,
  children,
}: {
  scale?: keyof typeof SCALE
  center?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <h2
      className={cn(
        "font-medium text-balance text-fg-strong",
        SCALE[scale],
        center && "mx-auto text-center",
        scale === "pinnacle" ? "mb-l-block md:mb-24" : "mb-l-block",
        className
      )}
    >
      {children}
    </h2>
  )
}

/**
 * The frame every block of agent output sits in — border, label, one scroll
 * context. `Raw` is the frame plus a `pre`, which is what a block of text
 * wants; a diff and a feed want rows that bleed to both edges, so they take
 * the frame and draw their own body.
 *
 * `action` is one control pinned to the top right corner, over the body rather
 * than in a bar of its own: a terminal that can be copied stays one rectangle
 * instead of becoming two stacked ones.
 *
 * `scroll` caps the height below `md`. That is the `collapse` mobile branch:
 * a dense block becomes a short scrollable window instead of a metre of page.
 *
 * Mono is not decoration in either: the system reads monospace as "came out of
 * the transcript", sans as "our words about it".
 */
export function Frame({
  label,
  action,
  scroll,
  className,
  children,
}: {
  label?: ReactNode
  action?: ReactNode
  scroll?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "relative flex min-w-0 flex-col overflow-hidden rounded-landing border border-border-default bg-raised",
        className
      )}
    >
      {action ? <div className="absolute right-3 top-2.5 z-10">{action}</div> : null}
      {label ? (
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-2 font-mono text-l-code-sm text-fg-muted">
          {label}
        </div>
      ) : null}
      <div className={cn("min-h-0 flex-1 overflow-auto", scroll && "max-h-64 md:max-h-none")}>
        {children}
      </div>
    </div>
  )
}

/**
 * `wrap` trades the sideways scroll for a soft wrap. A block whose longest line
 * is the width of the column at 1440 still overflows at 1280, and a column of
 * machine output that has to be dragged sideways is one the reader skips — so
 * where the shape survives a wrapped line, it wraps.
 */
export function Raw({
  label,
  action,
  scroll,
  wrap,
  className,
  children,
}: {
  label?: ReactNode
  action?: ReactNode
  scroll?: boolean
  wrap?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <Frame label={label} action={action} scroll={scroll} className={className}>
      <pre
        className={cn(
          "min-w-full px-4 py-3 font-mono text-l-code-sm text-fg tabular md:text-l-code",
          wrap ? "w-full whitespace-pre-wrap break-words" : "w-max whitespace-pre"
        )}
      >
        {children}
      </pre>
    </Frame>
  )
}

/**
 * The line under a proof that says where it came from — a command the reader
 * can run, a corpus the numbers were measured on, an output the block above is
 * a copy of. Never a path into this repository: a file and a line number are
 * not something a reader can check, and they read as a citation of ourselves.
 */
export function Provenance({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <p className={cn("font-mono text-l-code-sm text-fg-muted", className)}>{children}</p>
  )
}

/** Sans caption: our sentence about a proof, never the proof itself. */
export function Caption({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return <p className={cn("text-l-caption text-fg-muted", className)}>{children}</p>
}

/** `rhythm.md: width: split` — two equal columns, stacked below `md`. */
export function Split({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn("grid gap-l-gutter-sm *:min-w-0 md:grid-cols-2 md:gap-l-gutter", className)}>
      {children}
    </div>
  )
}

/**
 * ponytail: stub top bar — wordmark and one CTA, no nav, no scroll state, no
 * mobile menu. It is sticky so the CTA survives the nine sections; add real
 * links here when there is a second destination to link to.
 */
export function TopBar() {
  return (
    <header className="sticky top-0 z-50 w-full bg-canvas">
      <div className="mx-auto flex h-16 w-full items-center justify-between px-l-gutter-sm md:px-16">
        <span className="text-l-lead font-semibold tracking-tight text-fg-strong">ISY</span>
        <a
          href="/dashboard"
          className="inline-flex h-9 items-center rounded-full bg-fg-strong px-4 text-l-caption font-semibold text-canvas transition-opacity duration-fast ease-isy hover:opacity-90"
        >
          Start free beta
        </a>
      </div>
    </header>
  )
}
