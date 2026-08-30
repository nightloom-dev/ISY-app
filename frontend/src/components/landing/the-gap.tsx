import { cn } from "@/lib/utils"
import { SEVERITY_CLASS, type Severity } from "@/lib/isy"

import { Container, Section, SectionHeading } from "./chrome"

type Entry =
  | { kind: "line"; at: string; severity: Severity; text: string }
  | { kind: "gap"; height: number }
  /** A pause long enough to be its own event on the timeline. */
  | { kind: "break"; height: number; label: string; dim?: boolean }

const TIMELINE: Entry[] = [
  {
    kind: "line",
    at: "06:12",
    severity: "critical",
    text: "A failing assertion was relaxed until it passed; the code under it never changed.",
  },
  { kind: "gap", height: 26 },
  {
    kind: "line",
    at: "14:04",
    severity: "assumption",
    text: "A fix was written, reported as applied, and never run once.",
  },
  { kind: "gap", height: 25 },
  {
    kind: "line",
    at: "21:30",
    severity: "friction",
    text: "An approach was built out, then reverted in full — nothing of it reached the diff.",
  },
  { kind: "break", height: 84, label: "34 min · no tool call, no message" },
  {
    kind: "line",
    at: "55:48",
    severity: "critical",
    text: "An error was caught and swallowed so the run would come back green.",
  },
  { kind: "gap", height: 35 },
  {
    kind: "line",
    at: "68:26",
    severity: "friction",
    text: "Your manual edit to the same file was overwritten by the next write.",
  },
  { kind: "gap", height: 37 },
  {
    kind: "line",
    at: "82:03",
    severity: "critical",
    text: "A destructive command ran against a path outside the working tree.",
  },
  { kind: "break", height: 48, label: "NEXT DAY", dim: true },
  {
    kind: "line",
    at: "09:58",
    severity: "assumption",
    text: "The next morning, work resumed against the file state the agent remembered, not the state on disk.",
  },
]

/** The gutter that holds the timestamps on desktop; the rail sits at its edge. */
const GUTTER = "md:pl-14"

export function TheGap() {
  return (
    <Section>
      <Container width="narrow" className="flex flex-col gap-6 md:gap-l-stack-lg">
        <SectionHeading
          eyebrow="The gap"
          title="What the reviewer never sees."
        />
        <p className="-mt-2 text-[15px]/[24px] text-fg-muted">
          One session. Timecodes are minutes from the first tool call.
        </p>

        <div className="flex flex-col pt-1.5 md:pt-2">
          {TIMELINE.map((entry, i) =>
            entry.kind === "line" ? (
              <TimelineLine key={i} {...entry} />
            ) : entry.kind === "gap" ? (
              <Rail key={i} height={entry.height} />
            ) : (
              <TimelineBreak key={i} {...entry} />
            )
          )}
        </div>
      </Container>
    </Section>
  )
}

function TimelineLine({
  at,
  severity,
  text,
}: {
  at: string
  severity: Severity
  text: string
}) {
  return (
    <div className={GUTTER}>
      <div className="relative flex flex-col gap-[3px] border-l border-fg-faint pl-5 md:gap-0 md:pl-[27px]">
        <span
          aria-hidden
          className={cn(
            "absolute top-[5px] -left-[3.5px] size-[7px] rounded-full md:top-[9px]",
            SEVERITY_CLASS[severity].line
          )}
        />
        {/* One stamp, two places: stacked above the line on mobile, lifted out
            into the 56px gutter on desktop. */}
        <time className="tabular font-mono text-[11px]/[18px] text-fg-muted md:absolute md:top-1 md:right-[calc(100%+10px)]">
          {at}
        </time>
        <p className="text-[15px]/[25px] text-fg">{text}</p>
      </div>
    </div>
  )
}

function Rail({ height }: { height: number }) {
  return (
    <div className={GUTTER} style={{ height }}>
      <div className="h-full border-l border-fg-faint" />
    </div>
  )
}

function TimelineBreak({
  height,
  label,
  dim,
}: {
  height: number
  label: string
  dim?: boolean
}) {
  return (
    <div className={cn(GUTTER, "flex items-center")} style={{ height }}>
      <span
        aria-hidden
        className="h-full w-px shrink-0 bg-[repeating-linear-gradient(to_bottom,var(--color-fg-faint)_0_3px,transparent_3px_8px)]"
      />
      <span
        className={cn(
          "pl-[26px] font-mono text-[11px]/[18px]",
          dim ? "tracking-[0.09em] text-fg-faint" : "text-fg-muted"
        )}
      >
        {label}
      </span>
    </div>
  )
}
