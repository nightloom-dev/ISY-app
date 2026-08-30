import type { ReactNode } from "react"

import { Container, Section, SectionHeading } from "./chrome"

const STATEMENTS: ReactNode[] = [
  <>
    Redaction runs on your machine. <InlineCode>.env</InlineCode> files,
    credential files and matched secret values are replaced before the first
    byte goes out.
  </>,
  <>
    Raw transcript files are never uploaded. ISY parses them locally and sends
    the compacted record.
  </>,
  <>
    Triage never receives tool results, file contents or command output. Not as
    policy — they are not in its input.
  </>,
  <>
    Your prompts and the agent&rsquo;s thinking are never reproduced verbatim in
    a comment or a report. This one is a rule in the prompt, not a property of
    the schema. We would rather tell you which kind of guarantee it is.
  </>,
]

const FLOWS: { label: string; rows: ReactNode[] }[] = [
  {
    label: "Stays on your machine",
    rows: [
      "Raw session transcript files",
      <>
        <InlineCode>.env</InlineCode> and credential files
      </>,
      "Secret values, replaced before upload",
    ],
  },
  {
    label: "Sent to ISY",
    rows: [
      "Compacted records",
      "The diff of the pull request",
      "Repository and PR metadata",
      "Detector candidates",
    ],
  },
  {
    label: "Sent to the model",
    rows: [
      "Counts, timings, candidates",
      "Thinking metadata",
      "Tool names, not their output",
    ],
  },
]

export function Privacy() {
  return (
    <Section>
      <Container className="flex flex-col gap-6 md:gap-l-stack-lg">
        <SectionHeading
          eyebrow="Privacy"
          title="The raw session never leaves your machine."
          lead="What leaves is a compacted record — the commands, the files touched, the counts, the timings. Not your source."
        />

        <ul className="flex max-w-l-narrow flex-col gap-l-stack-sm">
          {STATEMENTS.map((statement, i) => (
            <li
              key={i}
              className="flex gap-2 text-[15px]/[25px] text-fg"
            >
              <span aria-hidden className="shrink-0 text-fg-muted">
                •
              </span>
              <span>{statement}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-col overflow-hidden rounded-landing border border-border-default bg-panel md:flex-row">
          {FLOWS.map((flow, i) => (
            <div
              key={flow.label}
              className={
                "flex flex-1 flex-col gap-l-stack-sm p-4" +
                (i < FLOWS.length - 1
                  ? " border-b border-border-subtle md:border-r md:border-b-0"
                  : "")
              }
            >
              <p className="text-l-meta font-semibold tracking-eyebrow text-fg-muted uppercase">
                {flow.label}
              </p>
              {flow.rows.map((row, j) => (
                <div key={j} className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="shrink-0 font-mono text-l-caption text-fg-muted"
                  >
                    +
                  </span>
                  <span className="text-l-caption text-fg">{row}</span>
                </div>
              ))}
            </div>
          ))}
        </div>

        <p className="max-w-l-narrow text-l-caption text-fg-muted">
          When a signal points at a specific file, the relevant lines go with
          it. Nothing else from that file does.
        </p>
      </Container>
    </Section>
  )
}

function InlineCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-sm bg-gh-inline-code px-[5px] py-px font-mono text-l-meta text-fg">
      {children}
    </code>
  )
}
