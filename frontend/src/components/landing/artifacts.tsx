import type { ReactNode } from "react"
import { ArrowRight } from "lucide-react"
import { Container, H2, Eyebrow, Section } from "./chrome"
import { Panel, PanelHeader } from "./code"
import { DashboardReplica } from "./dashboard-replica"
import { PRComment } from "./pr-comment"
import { ReportReplica } from "./report-replica"

const NOTES = [
  "$ isy notes | claude -p -",
  "",
  "Restore the retry assertion in tests/payments/retry.test.ts:41 to",
  "toHaveBeenCalledTimes(3), then fix the retry loop in",
  "src/payments/retry.ts:24 so the third attempt is actually made.",
  "Do not weaken the test to make it pass.",
]

export function Artifacts() {
  return (
    <Section>
      <Container className="flex flex-col gap-10 md:gap-l-block">
        <div className="flex flex-col gap-l-stack-sm">
          <Eyebrow>What lands in your PR</Eyebrow>
          <H2>One comment. Or nothing at all.</H2>
        </div>

        <Artifact
          title="Sticky comment"
          caption="One comment per pull request. It is updated in place, never posted twice, and it carries only what survived the gate."
          context={
            <>
              <GithubMark />
              acme/checkout · pull #482
            </>
          }
        >
          <PRComment />
        </Artifact>

        <Artifact
          title="Fix prompt"
          caption="Every signal ships with the prompt that resolves it. Pipe the notes straight back into the agent that wrote the code."
        >
          <Panel>
            <PanelHeader label="your terminal" meta="acme/checkout · #482" />
            <div className="flex flex-col overflow-x-auto bg-raised p-4">
              {NOTES.map((line, i) => (
                <span
                  key={i}
                  className={
                    "font-mono text-[13px]/[21px] whitespace-pre " +
                    (i === 0 ? "text-fg-strong" : "text-fg")
                  }
                >
                  {line || " "}
                </span>
              ))}
            </div>
          </Panel>
        </Artifact>

        <Artifact
          title="Web report"
          caption="The comment links here. The full session: friction index, where the runs and the pauses were, the transcript with tool results opened, and every insight tied to the record it came from."
        >
          <ScrollWrap>
            <ReportReplica />
          </ScrollWrap>
        </Artifact>

        <Artifact
          title="Dashboard"
          caption="Open pull requests, the runs behind them, and the files your agents keep stumbling on."
        >
          <ScrollWrap>
            <DashboardReplica />
          </ScrollWrap>
        </Artifact>
      </Container>
    </Section>
  )
}

/**
 * The two big replicas are the one thing on the landing that cannot reflow:
 * shrunk to 335px they stop being a picture of the product. Below `md` they
 * keep their 1136px width and scroll sideways instead — the fade and the
 * badge are how the artboard says so.
 */
function ScrollWrap({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      <div className="overflow-x-auto rounded-landing md:overflow-visible">
        {children}
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-24 rounded-r-landing bg-gradient-to-r from-transparent to-canvas/90 md:hidden"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border-strong bg-raised shadow-float md:hidden"
      >
        <ArrowRight className="size-4 text-fg-strong" />
      </span>
    </div>
  )
}

/* lucide-react v1 dropped brand icons; the mark is inlined rather than
   pulling a second icon package in for one glyph. */
function GithubMark() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className="size-3.5 shrink-0 fill-current"
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}

function Artifact({
  title,
  caption,
  context,
  children,
}: {
  title: string
  caption: string
  context?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex w-full flex-col gap-l-stack">
      <div className="flex flex-col gap-2">
        <h3 className="text-l-h3 font-semibold text-fg-strong">{title}</h3>
        <p className="max-w-l-hero text-[15px]/[25px] text-fg">{caption}</p>
      </div>
      {context ? (
        <p className="flex items-center gap-1.5 font-mono text-l-code text-fg-muted">
          {context}
        </p>
      ) : null}
      {children}
    </div>
  )
}
