import Link from "next/link"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"
import { PRIVACY_PATH, TERMS_PATH } from "@/lib/routes"
import { IsyMark } from "@/components/isy-mark"

import { Reveal } from "./reveal"

/**
 * Landing primitives. Every value here is a token from `globals.css` or a
 * multiple of `--spacing` (4px); the landing introduces none of its own.
 *
 * The landing is the one responsive surface in the product, and it has exactly
 * one breakpoint: below `md` is the mobile artboard, at or above it the desktop
 * one. `rhythm.md` assigns each section a surface, a width, a vertical padding
 * and a claim scale - those four props are the whole contract.
 */

/** `rhythm.md: surface`. base = canvas, raised = panel, sunken = drawer. */
const SURFACE = {
  base: "bg-canvas",
  raised: "bg-panel",
  sunken: "bg-drawer",
} as const

/**
 * `rhythm.md: padding`, in 4px units. The three classes of the rhythm are
 * unchanged and so are their assignments; what changed is the scale itself -
 * 96 / 128 / 160 became 72 / 96 / 120. At the section lengths the page ended
 * up with, the original gaps read as the page having stopped rather than as a
 * pause between two claims. Mobile still takes half: the desktop numbers are
 * measured against a 1440 viewport and read as dead air on a 375 one.
 */
const PADDING = {
  72: "py-9 md:py-18",
  96: "py-12 md:py-24",
  120: "py-15 md:py-30",
} as const

/**
 * `rhythm.md: width`. The three containers are nested, not independent: full
 * is wider than split, split wider than narrow, so a width change is felt as
 * the column moving rather than as a new page.
 *
 * full has no max-width - it is the viewport minus a 64px bleed, which is what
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
  still,
  className,
  children,
}: {
  id: string
  surface: Surface
  padding: Padding
  width: Width
  /**
   * Opt out of the shared entrance. Two sections take it: 01, which is above
   * the fold and so has nothing to wait for - it plays its own sequence off
   * the first frame instead of off an observer - and 03, whose scene is
   * pinned, where a transform on an ancestor of a `sticky` element is a fight
   * not worth having for 200ms of fade.
   */
  still?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section id={id} className={cn("w-full", SURFACE[surface], PADDING[padding])}>
      <div className={cn("mx-auto w-full", WIDTH[width], className)}>
        {still ? children : <Reveal>{children}</Reveal>}
      </div>
    </section>
  )
}

/**
 * `rhythm.md: scale`. Four steps off the landing type scale:
 * pinnacle = `l-hero`, major = `l-h1`, normal = `l-h2`, minor = `l-h2-sm`.
 *
 * `major` is the step between the peak and the body of a page, and only a page
 * whose peak is its own claim can afford it: at 56/40 the two are a step apart
 * rather than the 56/30 the landing needs, where the first screen has to read
 * as the top of a page nine sections long.
 *
 * The pinnacle exists once per page - the landing spends it in 01, `/pricing`
 * on its own first screen - and `--text-l-hero` exists for that one claim.
 * Below `md` all three drop a step - the peak to `l-h1-sm`, because 56px on a
 * 375 viewport is the whole first screen and nothing else.
 */
const SCALE = {
  pinnacle: "text-l-h1-sm md:text-l-hero max-w-[20em]",
  major: "text-l-h1-sm md:text-l-h1 max-w-[22em]",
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
 * The frame every block of agent output sits in - border, label, one scroll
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
        "group relative flex min-w-0 flex-col overflow-hidden rounded-landing border border-border-default bg-raised",
        className
      )}
    >
      {action ? <div className="absolute right-3 top-2.5 z-10">{action}</div> : null}
      {label ? (
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-2 font-mono text-l-code-sm text-fg-muted">
          {label}
        </div>
      ) : null}
      {/* Horizontal only, and no rail: the bar is 10px of real layout box, so on
          a frame sized by its own content it also pulls a vertical one in after
          it. Below `md` the cap makes the vertical scroll real, and there it is
          wanted. */}
      <div
        className={cn(
          "min-h-0 flex-1 overflow-x-auto scrollbar-none",
          scroll
            ? "max-h-64 overflow-y-auto md:max-h-none md:overflow-y-hidden"
            : "overflow-y-hidden"
        )}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * `wrap` trades the sideways scroll for a soft wrap. A block whose longest line
 * is the width of the column at 1440 still overflows at 1280, and a column of
 * machine output that has to be dragged sideways is one the reader skips - so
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
 * The line under a proof that says where it came from - a command the reader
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

/** `rhythm.md: width: split` - two equal columns, stacked below `md`. */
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
 * ponytail: stub top bar - lockup, three nav links and one CTA; no scroll
 * state, no mobile menu, and the nav is hidden below `md` rather than folded
 * into one. All three links point at their routes.
 */
const NAV = [
  { label: "Pricing", href: "/pricing" },
  { label: "Docs", href: "/docs" },
  { label: "Contact", href: "/contact" },
] as const

/**
 * The footer's own list, not the nav's.
 *
 * It used to be `NAV` itself, which was right while the two wanted the same
 * three links. They no longer do: the top bar sells the product - Pricing,
 * Docs, Contact - and the bottom of the page is where a reader looks for the
 * legal documents and for the source. Repeating the bar's three links under it
 * only made the footer a second, weaker copy of the header.
 */
const FOOTER_NAV = [
  { label: "Privacy", href: PRIVACY_PATH },
  { label: "Terms", href: TERMS_PATH },
  { label: "GitHub", href: "https://github.com/nightloom-dev" },
] as const

export function TopBar({
  /**
   * Where the skip link jumps. The landing's first content is its own hero;
   * every other page that wears this bar has to name its own, or the first Tab
   * lands nowhere.
   */
  skipTo = "#s01",
}: {
  skipTo?: string
}) {
  return (
    /* The glass has to have something to refract. An opaque bar would blur its
       own flat fill and read as a plain translucent button, so the bar itself
       goes translucent and blurs the page scrolling under it. */
    <header className="sticky top-0 z-50 w-full border-b border-white/[0.08] bg-canvas/72 backdrop-blur-xl backdrop-saturate-150">
      {/* First focusable on the page, parked above its own top edge until it
          takes focus. Without it the first Tab lands inside the hero replica. */}
      <a
        href={skipTo}
        className="absolute left-l-gutter-sm top-0 z-10 -translate-y-full rounded-b-landing bg-fg-strong px-4 py-2 text-l-caption font-semibold text-canvas transition-transform duration-[var(--duration-fast)] ease-out focus-visible:translate-y-0 md:left-16"
      >
        Skip to content
      </a>

      <div className="mx-auto flex h-16 w-full items-center justify-between px-l-gutter-sm md:px-16">
        <Link
          href="/#s01"
          aria-label="ISY - to the top"
          className="flex items-center gap-2 text-fg-strong transition-opacity duration-[var(--duration-base)] ease-out hover:opacity-[0.72] hover:duration-[var(--duration-fast)]"
        >
          <IsyMark className="h-7 w-auto" />
          <span className="text-l-h3 font-semibold tracking-tight">ISY</span>
        </Link>
        <nav className="flex items-center gap-6">
          <ul className="hidden items-center gap-6 md:flex">
            {NAV.map(({ label, href }) => (
              <li key={label}>
                <Link
                  href={href}
                  className="text-l-caption text-fg-muted transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:duration-[var(--duration-fast)]"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          {/* `background-color`, not `opacity`: the button is already the
              brightest object on the page, and fading it dims the one thing
              that should get brighter under the cursor. */}
          <Link
            href="/#beta"
            className="inline-flex h-9 items-center rounded-full bg-fg-strong px-4 text-l-caption font-semibold text-canvas transition-[background-color,scale] duration-[var(--duration-base)] ease-out hover:bg-white hover:duration-[var(--duration-fast)] active:scale-[0.99] active:duration-[80ms]"
          >
            Join beta
          </Link>
        </nav>
      </div>
    </header>
  )
}

/**
 * Every public page ends with this, the landing included: a reader who has
 * scrolled to the bottom is looking for the legal documents or the source, and
 * a page that ends on its last section leaves them nowhere to look.
 *
 * The row wraps rather than scrolls. Three links at 13px clear a 375 viewport
 * with room to spare.
 */
export function Footer() {
  return (
    <footer className="w-full border-t border-border-subtle bg-canvas">
      <div className="mx-auto flex w-full flex-col items-start gap-l-stack px-l-gutter-sm py-8 md:flex-row md:items-center md:justify-between md:px-16">
        <Link
          href="/"
          className="text-l-lead font-semibold tracking-tight text-fg-strong transition-opacity duration-[var(--duration-base)] ease-out hover:opacity-[0.72] hover:duration-[var(--duration-fast)]"
        >
          ISY
        </Link>

        <ul className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {FOOTER_NAV.map(({ label, href }) => (
            <li key={label}>
              <Link
                href={href}
                /* One list, one of whose entries leaves the site. `Link` handles
                   an absolute href fine, but the tab it opens has to be cut
                   loose from this one. */
                {...(href.startsWith("http")
                  ? { target: "_blank", rel: "noreferrer noopener" }
                  : {})}
                className="text-l-caption text-fg-muted transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:duration-[var(--duration-fast)]"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>

        <p className="text-l-caption text-fg-muted tabular">
          © {new Date().getFullYear()} ISY - Built by{" "}
          <a
            href="https://nightloom-dev.com"
            target="_blank"
            rel="noreferrer noopener"
            className="underline-offset-2 transition-colors duration-[var(--duration-base)] ease-out hover:text-fg-strong hover:underline hover:duration-[var(--duration-fast)]"
          >
            Nightloom Development
          </a>
        </p>
      </div>
    </footer>
  )
}
