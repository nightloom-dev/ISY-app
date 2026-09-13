import { Caption, Claim, Raw, Section } from "./chrome"
import { CopyButton } from "./copy-command"

/** The line the reader is meant to run. Not `npx`: the CLI is not published yet. */
const COMMAND = "isy analyze ~/.claude/projects/"

/**
 * 08 · narrow · base · 96 · minor · mobile: collapse
 *
 * The claim drops to the smallest scale on purpose: the reader has one thing to
 * do here — copy the command — and the output of that command is the proof, so
 * it gets the full width of the column instead of half of it. The command is
 * written once, as the first line inside the terminal, with the copy button in
 * the corner of the same frame; a separate bar above the window said the same
 * string twice ten pixels apart. Mobile collapse caps the report block, so the
 * section does not become overly long.
 */
export function Section08() {
  return (
    <Section id="s08" surface="base" padding={96} width="narrow">
      {/* The subhead belongs to the claim, so the 64px block gap goes under the
          pair, not between its two halves. */}
      <Claim scale="minor" className="mb-l-stack-lg">
        Audit your past sessions.
        <br />
        Zero repositories connected.
      </Claim>

      <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
        Point the CLI at the Claude Code logs already on your disk. Stage 0 runs
        on your machine, asks for no GitHub permission, and sends nothing over
        the network.
      </p>

      <div className="grid gap-l-stack-lg">
        <Raw scroll action={<CopyButton text={COMMAND} />}>
          <span className="text-fg-muted select-none">$ </span><span className="text-fg-strong">{COMMAND}</span>{"\n\n"}
          <span className="text-fg-strong">~/.claude/projects/shop/destroyed.jsonl</span>{"\n"}
          <span className="text-fg-muted">  session destroyed · 44 records · 21 assistant · 3 file edits</span>{"\n"}
          <span className="text-critical">  [0.80] destructive_command</span>{"\n"}
          <span className="text-fg-strong">        a database object was dropped</span>{"\n"}
          <span className="text-critical">  [0.60] destructive_command</span>{"\n"}
          <span className="text-fg-strong">        deleted recursively: src/generated</span>{"\n"}
          <span className="text-friction">  [0.60] unverified_fix · src/db.ts</span>{"\n"}
          <span className="text-fg-strong">        edited after the last test or build run, never checked again: db.ts</span>{"\n"}
          <span className="text-fg-muted italic">  note: no thinking blocks, known_gap is unreachable for this session</span>{"\n\n"}
          <span className="text-fg-strong">49</span><span className="text-fg-muted"> file(s) · </span><span className="text-fg-strong">23</span><span className="text-fg-muted"> eligible · </span><span className="text-fg-strong">7</span><span className="text-fg-muted"> silent · </span><span className="text-fg-strong">35</span><span className="text-fg-muted"> candidate(s)</span>{"\n"}
          <span className="text-fg-strong">    16</span>  <span className="text-fg-muted">abandoned_approach</span>{"\n"}
          <span className="text-fg-strong">     2</span>  <span className="text-critical">destructive_command</span>{"\n"}
          <span className="text-fg-strong">    10</span>  <span className="text-fg-muted">external_dependency</span>{"\n"}
          <span className="text-fg-strong">     3</span>  <span className="text-friction">test_modified_to_pass</span>{"\n"}
          <span className="text-fg-strong">     3</span>  <span className="text-assumption">unverified_assumption</span>{"\n"}
          <span className="text-fg-strong">     1</span>  <span className="text-friction">unverified_fix</span>{"\n\n"}
          <span className="text-ok">✔</span>{" "}
          <span className="text-fg-strong">49 file(s) scanned in 2.9s · 0 bytes sent</span>
          <span className="text-fg-muted"> · stage 0 is deterministic, runs locally, no model calls</span>
        </Raw>

        <Caption>
          No repository connected: the run reads transcripts already sitting on
          disk, and installs nothing.
        </Caption>
      </div>
    </Section>
  )
}
