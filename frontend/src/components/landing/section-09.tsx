import Link from "next/link"

import { PRIVACY_PATH, SIGN_IN_PATH, TERMS_PATH } from "@/lib/routes"

import { Caption, Claim, Frame, Section, Split } from "./chrome"
import { CopyCommand } from "./copy-command"

/** The App's public page; the slug follows the App's name, so a rename moves it. */
const INSTALL_URL = "https://github.com/apps/iseeyaai"

/**
 * Install and pairing on one line, because `CopyCommand` copies one line and a
 * reader who has never installed the CLI has nothing for a bare `isy init` to
 * run. The bin is `isy` whatever the package is called, so everything after
 * this - and every hook - is the short name.
 */
const COMMAND = "npm install -g @nightloom/isy && isy init"

/** `commands/init.ts`, compressed to what the reader has to believe. */
const DONE = [
  "Authenticated via GitHub",
  "Attached hooks to Claude Code & Codex CLI",
  "Ready. Next commit will be analyzed.",
]

/** The card header: the step number, then what the step is. */
function Step({ n, title }: { n: string; title: string }) {
  return (
    <span>
      <span className="text-fg-strong">{n}</span> · {title}
    </span>
  )
}

/**
 * 09 · narrow · raised · 96 · normal · low density · mobile: stack
 *
 * The last surface change, and the narrowest column since 05. The claim names
 * two steps, so the section is two boxes rather than one column of prose -
 * one per step, side by side, in the order they are done. Everything the CLI
 * prints beyond "it worked" belongs in the docs, not here.
 */
export function Section09() {
  return (
    <Section id="s09" surface="raised" padding={96} width="narrow">
      <Claim className="mb-l-stack">Two steps. Automated forever.</Claim>
      <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
        Connect your GitHub repository once, run the local init on your machine.
        Everything after that runs silently in the background.
      </p>

      <Split>
        <Frame label={<Step n="01" title="Install GitHub App" />}>
          <div className="grid h-full content-start gap-l-stack p-4">
            <Caption>
              Pick the repositories in one click. Read-only on pull requests, plus
              the right to leave a single comment.
            </Caption>
            {/* The other half of what the landing counts, next to the copied
                install command. An attribute rather than an `onClick` because
                the click leaves the site: Umami reads `data-umami-event` itself
                and has no outbound-link switch to turn on instead. */}
            <a
              href={INSTALL_URL}
              target="_blank"
              rel="noreferrer"
              data-umami-event="Install GitHub App"
              className="inline-flex h-9 items-center justify-self-start rounded-full bg-fg-strong px-4 text-l-caption font-semibold text-canvas transition-[background-color,scale] duration-[var(--duration-base)] ease-out hover:bg-white hover:duration-[var(--duration-fast)] active:scale-[0.99] active:duration-[80ms]"
            >
              Install on GitHub ↗
            </a>
          </div>
        </Frame>

        <Frame label={<Step n="02" title="Initialize your CLI" />}>
          <div className="grid h-full content-start gap-l-stack p-4">
            <CopyCommand command={COMMAND} />
            <pre className="grid gap-1 font-mono text-l-code-sm text-fg md:text-l-code">
              {DONE.map((line) => (
                <span key={line}>
                  <span className="text-ok">✓</span> {line}
                </span>
              ))}
            </pre>
          </div>
        </Frame>
      </Split>

      {/* Where the top bar's CTA lands; `scroll-mt` clears the sticky bar. */}
      <div id="beta" className="mt-l-gutter scroll-mt-20">
        <Frame label="Join the beta">
          <div className="grid gap-l-stack p-4">
            <Caption>
              ISY is in open beta. Sign in with GitHub and the dashboard is yours
              right away - no invite, no line to wait in.
            </Caption>
            <a
              href={SIGN_IN_PATH}
              className="inline-flex h-9 items-center justify-self-start rounded-full bg-fg-strong px-4 text-l-caption font-semibold text-canvas transition-[background-color,scale] duration-[var(--duration-base)] ease-out hover:bg-white hover:duration-[var(--duration-fast)] active:scale-[0.99] active:duration-[80ms]"
            >
              Join beta with GitHub
            </a>
            {/* The button leads to the sign-in, and the sign-in creates the
                account: both documents belong where the reader is deciding,
                not only in the footer they may never scroll to. */}
            <p className="text-l-meta text-fg-muted">
              By joining you agree to the{" "}
              <Link href={TERMS_PATH} className="text-fg underline underline-offset-4 hover:text-fg-strong">
                Terms
              </Link>{" "}
              and the{" "}
              <Link href={PRIVACY_PATH} className="text-fg underline underline-offset-4 hover:text-fg-strong">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        </Frame>
      </div>
    </Section>
  )
}
