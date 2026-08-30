import { cn } from "@/lib/utils"

import { Container, Section, SectionHeading } from "./chrome"
import { Panel, PanelHeader } from "./code"

const FUNNEL = [
  { value: "15", label: "candidates found", strong: false },
  { value: "12", label: "dropped by the gate", strong: false },
  { value: "3", label: "published in the comment", strong: true },
]

/** Indentation is load-bearing here — it is the argument the block is making. */
const GATE_CODE: { text: string; tone?: "drop" | "demote" }[] = [
  { text: "for signal in candidates:" },
  { text: "    if not signal.anchor:" },
  { text: '        drop(signal, "anchor did not resolve")', tone: "drop" },
  { text: "    if not signal.survived_to_diff:" },
  { text: "        if signal.category not in ABSENCE_CATEGORIES:" },
  { text: "            demote(signal)", tone: "demote" },
  { text: "    collapse_duplicates(by=(category, file, anchor))" },
]

export function Gate() {
  return (
    <Section tight>
      <Container className="flex flex-col gap-6 md:gap-l-stack-lg">
        <SectionHeading
          eyebrow="The gate"
          title="The model finds. The code decides."
          lead="Nothing the model produces is published on trust. Every candidate passes through fixed rules, and the thresholds are not a secret."
        />

        <div className="flex flex-col gap-10 md:flex-row md:gap-8">
          <div className="flex flex-col gap-6 md:w-[660px] md:shrink-0">
            <div className="flex flex-col gap-l-stack-sm">
              <div className="flex gap-4 md:gap-6">
                {FUNNEL.map((metric) => (
                  <div key={metric.label} className="flex flex-1 flex-col gap-1">
                    <span
                      className={cn(
                        "tabular text-l-stat-sm font-semibold md:text-l-stat",
                        metric.strong ? "text-fg-strong" : "text-fg-muted"
                      )}
                    >
                      {metric.value}
                    </span>
                    <span className="font-mono text-l-meta text-fg-muted">
                      {metric.label}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[15px]/[25px] text-fg">
                Twelve of fifteen candidates never reach the pull request —
                stronger than any accuracy number we could print here.
              </p>
            </div>

            <Panel>
              <PanelHeader
                label="publication rules"
                meta="runs on the machine, no model involved"
              />
              <div className="flex flex-col overflow-x-auto bg-raised p-4">
                {GATE_CODE.map((line, i) => (
                  <span
                    key={i}
                    className={cn(
                      "font-mono text-[13px]/[21px] whitespace-pre",
                      line.tone === "drop"
                        ? "text-critical"
                        : line.tone === "demote"
                          ? "text-friction"
                          : "text-fg"
                    )}
                  >
                    {line.text}
                  </span>
                ))}
              </div>
            </Panel>
          </div>

          <div className="flex flex-col gap-4 md:w-[444px] md:shrink-0">
            <h3 className="text-l-h3 font-semibold text-fg-strong">
              Every signal points at one record
            </h3>
            <p className="text-[15px]/[25px] text-fg">
              A record index the model invents resolves to an empty anchor, and
              an empty anchor is dropped before anything is published. That is
              the answer to &ldquo;does it hallucinate?&rdquo;
            </p>
            <div className="flex flex-col gap-2 rounded-landing border border-border-default bg-panel p-3.5">
              <span className="font-mono text-l-code text-fg">
                severity=high anchor=record 12
              </span>
              <span className="font-mono text-l-code text-fg-faint line-through decoration-fg-faint">
                severity=high anchor=record 41
              </span>
              <span className="font-mono text-l-code text-fg-muted">
                record 41 does not exist — dropped
              </span>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  )
}
