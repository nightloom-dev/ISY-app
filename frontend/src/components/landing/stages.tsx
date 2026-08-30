"use client"

import { useState } from "react"

import { cn } from "@/lib/utils"

import { Container, Section, SectionHeading } from "./chrome"
import { Panel, PanelHeader } from "./code"

const STAGES = [
  {
    num: "01",
    title: "Detectors",
    lead: "On your machine. No model involved — rules read the transcript.",
    body: "Zero candidates and the analysis ends: the pull request is never touched. Sessions under 20 assistant turns, or that touch no files, never enter at all.",
  },
  {
    num: "02",
    title: "Triage",
    lead: "The compacted representation only: counters, timings, candidates, thinking blocks, tool metadata.",
    body: "It does not see tool results, file contents or command output. When detector weights are already over the threshold, this stage is skipped.",
  },
  {
    num: "03",
    title: "Deep pass",
    lead: "Full transcripts plus the diff of the pull request.",
    body: "The only stage that reads everything — and the one the fewest sessions reach.",
  },
]

/** Each tab is a compaction rule; the worked example below stays the same one. */
const RULES = [
  {
    tab: "failed call",
    rule: "A failed call is passed through whole and flagged isError. Nothing is trimmed: the error text is the signal.",
  },
  {
    tab: "Bash",
    rule: "Bash output is cut from both ends and the number of removed lines is kept — the head shows what was run, the tail shows how it ended.",
  },
  {
    tab: "Edit",
    rule: "Edit keeps the file and the size of the change in lines, never the before and after text. Repeated edits to one file are the signal.",
  },
  {
    tab: "Write",
    rule: "Write keeps the file and the byte count, never the written content.",
  },
  {
    tab: "Read",
    rule: "Read keeps the file and the line count, not the contents. What matters is the order of reads relative to edits.",
  },
]

const RAW = [
  '{"type":"assistant","uuid":"c7d1-9b04-…","timestamp":',
  '  "2026-08-30T10:14:02Z","message":{"content":[{"type":',
  '  "tool_use","id":"toolu_02…","name":"Bash","input":{',
  '  "command":"pnpm migrate:up","timeout":120000}}]}}',
  '{"type":"user","uuid":"e83a-15cf-…","message":{"content":',
  '  [{"type":"tool_result","tool_use_id":"toolu_02…",',
  '  "content":"relation \\"payments\\" already exists\\n',
  '  at migrate/0142_payments.sql:7","is_error":true}]}}',
]

const COMPACT = [
  "{",
  '  "i": 41,',
  '  "at": "+1d 10:14:02",',
  '  "tool": "Bash",',
  '  "cmd": "pnpm migrate:up",',
  '  "out": ["relation \\"payments\\" already exists",',
  '          "at migrate/0142_payments.sql:7"],',
  '  "cut": 0,',
  '  "isError": true',
  "}",
]

export function Stages() {
  const [active, setActive] = useState(0)

  return (
    <Section>
      <Container className="flex flex-col gap-10 md:gap-l-block">
        <SectionHeading
          eyebrow="What the model actually sees"
          title="A transcript is not a prompt."
          lead="Most sessions never reach a model at all. The ones that do are read in stages, and each stage is allowed strictly less than the next."
        />

        <div className="flex flex-col gap-8 md:flex-row md:gap-6">
          {STAGES.map((stage) => (
            <div
              key={stage.num}
              className="flex flex-1 flex-col gap-l-stack-sm border-t border-border-strong pt-4"
            >
              <div className="flex items-center gap-2.5">
                <span className="tabular font-mono text-l-code text-fg-muted">
                  {stage.num}
                </span>
                <h3 className="text-l-h3 font-semibold text-fg-strong">
                  {stage.title}
                </h3>
              </div>
              <p className="text-[15px]/[25px] text-fg">{stage.lead}</p>
              <p className="text-l-caption text-fg-muted">{stage.body}</p>
            </div>
          ))}
        </div>

        <p className="max-w-l-hero text-l-caption text-fg-muted">
          Cost follows from that shape, not the other way round: the cheapest
          thing ISY can do with a session is decide it has nothing to say.
        </p>

        <div className="flex flex-col gap-l-stack">
          <div className="flex flex-col gap-2">
            <h3 className="text-l-h3 font-semibold text-fg-strong">
              From raw JSONL to one record
            </h3>
            <p className="max-w-l-hero text-[15px]/[25px] text-fg">
              The compaction is where the judgment lives. What gets kept, and
              what gets thrown away, decides what the model can conclude.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {RULES.map((rule, i) => (
              <button
                key={rule.tab}
                type="button"
                onClick={() => setActive(i)}
                aria-pressed={i === active}
                className={cn(
                  "cursor-pointer rounded-sm border px-2.5 py-[5px] font-mono text-l-code",
                  "transition-[color,background-color,border-color] duration-fast ease-isy",
                  i === active
                    ? "border-assumption-border bg-assumption-bg text-assumption"
                    : "border-border-default text-fg-muted hover:border-border-strong hover:text-fg"
                )}
              >
                {rule.tab}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-6 md:flex-row">
            <Panel className="flex-1 md:min-w-0">
              <PanelHeader label="Raw JSONL" meta="2 events · 1.2 KB" />
              <CodeBody lines={RAW} className="text-fg-muted" />
            </Panel>
            <Panel className="flex-1 md:min-w-0">
              <PanelHeader label="Compacted record" meta="1 record · 1.2 KB" />
              <CodeBody
                lines={COMPACT}
                className="text-fg"
                dimFirstAndLast
              />
            </Panel>
          </div>

          <p className="max-w-l-narrow border-t border-border-subtle pt-4 text-l-caption text-fg">
            {RULES[active].rule}
          </p>
        </div>
      </Container>
    </Section>
  )
}

function CodeBody({
  lines,
  className,
  dimFirstAndLast,
}: {
  lines: string[]
  className?: string
  dimFirstAndLast?: boolean
}) {
  return (
    <div className="flex flex-col overflow-x-auto bg-raised p-3.5">
      {lines.map((line, i) => (
        <span
          key={i}
          className={cn(
            "font-mono text-l-code whitespace-pre",
            dimFirstAndLast && (i === 0 || i === lines.length - 1)
              ? "text-fg-muted"
              : className
          )}
        >
          {line}
        </span>
      ))}
    </div>
  )
}
