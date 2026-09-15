import { Caption, Claim, Section, Split } from "./chrome"

/**
 * `commands/commit.ts:formatCommit` — prompt is muted, user input is strong,
 * program output is base fg. Replica matches `ISY: 3 possible signals…` — the
 * three stage 0 candidates of session 1, in the categories stage 0 can reach.
 *
 * The terminal is the moment of the commit; the pull request beside it is the
 * sticky comment as it stands after the second session pushed to the same
 * branch. That is why the comment carries a note the terminal never printed:
 * one comment per pull request, updated in place, and 06 opens the second of
 * its notes.
 */

/**
 * 04 · split · raised · 120 · normal · low density · mobile: stack
 *
 * Two destinations, side by side, because the claim is that there are exactly
 * two and no third: the terminal the developer just committed in, and the pull
 * request they were going to open anyway. Padding goes back up to 120 — this is
 * the last section before the turn, and it needs air on both sides of it.
 */
export function Section04() {
  return (
    <Section id="s04" surface="raised" padding={120} width="split">
      <Claim className="mb-l-stack">
        Delivered where you already work.
      </Claim>

      <p className="mb-l-block max-w-l-prose text-l-lead-sm text-fg-muted md:text-l-lead">
        ISY hooks into your git commit locally and updates in-place on your pull
        request. You never have to visit a dashboard to see what broke.
      </p>

      <Split className="gap-y-l-stack">
        <div className="order-1 flex h-full flex-col min-w-0 overflow-hidden rounded-landing border border-border-default bg-raised">
          <div className="border-b border-border-subtle px-4 py-2 font-mono text-l-code-sm text-fg-muted">
            terminal · post-commit
          </div>
          <pre className="flex-1 px-4 py-3 font-mono text-l-code-sm whitespace-pre-wrap break-words tabular md:text-l-code">
            <span className="text-fg-muted">$</span><span className="text-fg-strong"> git commit -m &quot;reset the local database and re-seed it&quot;</span>
            {"\n\n"}
            <span className="text-fg">ISY: 3 possible signals in this session</span>
            {"\n\n"}
            <span className="text-critical">destructive_command</span><span className="text-fg"> · a database object was dropped</span>
            {"\n"}
            <span className="text-critical">destructive_command</span><span className="text-fg"> · deleted recursively: src/generated</span>
            {"\n"}
            <span className="text-friction">unverified_fix</span><span className="text-fg"> · src/db.ts · edited after the last test or build run, never checked again: db.ts</span>
            {"\n\n"}
            <span className="text-fg-muted">$</span><span className="text-fg-strong"> isy notes</span>
            {"\n\n"}
            <span className="text-fg">nightloom-dev/shop#142 · fix/db-reconnect · 3 notes · https://api.isy.dev/r/9f2c…</span>
            {"\n\n"}
            <span className="text-fg-muted">$</span><span className="text-fg-strong"> isy notes | claude -p -</span>
          </pre>
        </div>

        <div className="order-3 flex h-full flex-col min-w-0 overflow-hidden rounded-landing border border-gh-border bg-gh-canvas md:order-2">
          {/* The reader has to recognise their own pull request, so the replica
              is drawn in GitHub's palette (`--color-gh-*`), not in ISY's. */}
          <div className="border-b border-gh-border-muted bg-gh-subtle px-4 py-2 font-mono text-l-code-sm text-gh-fg-muted">
            isy commented on #142
          </div>

          <div className="grid gap-4 px-4 py-4">
            <p className="text-l-body font-semibold text-gh-fg">
              🔍 ISY — agent session notes
            </p>

            <div className="grid gap-1.5">
              <p className="font-mono text-l-code-sm leading-snug text-gh-fg-muted">
                {/* The chip is stage 2's `files[0]`, not stage 0's `filePath`:
                    `detectDestructiveCommand` sets no path — a dropped database
                    is not a file — but the signal still names where a reviewer
                    has to look, which is the reconnect the drop forced. */}
                <span className="font-semibold text-gh-fg">Destructive command</span>
                {" · high · 90% · "}
                <span className="rounded bg-gh-inline-code px-1.5 py-0.5 text-gh-accent">
                  src/db.ts
                </span>
              </p>
              <p className="text-l-caption leading-snug text-gh-fg">
                A database object was dropped inside the session. The diff carries
                only the reconnect in src/db.ts that followed it.
              </p>
              <p className="pt-1 font-mono text-l-code-sm text-gh-fg-muted">
                ▸ Session trail · 5 of 44 steps · 26 Aug 2026 16:58–17:02 UTC
              </p>
              <p className="font-mono text-l-code-sm text-gh-fg-muted">
                ▸ 🤖 Prompt for AI agents
              </p>
            </div>

            <div className="grid gap-1.5">
              <p className="font-mono text-l-code-sm leading-snug text-gh-fg-muted">
                <span className="font-semibold text-gh-fg">Resumed on stale context</span>
                {" · medium · 75% · "}
                <span className="rounded bg-gh-inline-code px-1.5 py-0.5 text-gh-accent">
                  prisma/seed.ts
                </span>
              </p>
              <p className="text-l-caption leading-snug text-gh-fg">
                The session paused for 1h37 after a failing test run and resumed
                straight into an edit of prisma/seed.ts, last read before the pause.
              </p>
              <p className="pt-1 font-mono text-l-code-sm text-gh-fg-muted">
                ▸ Session trail · 5 of 42 steps · 27 Aug 2026 09:52–11:41 UTC
              </p>
              <p className="font-mono text-l-code-sm text-gh-fg-muted">
                ▸ 🤖 Prompt for AI agents
              </p>
            </div>
          </div>
        </div>

        <div className="order-2 mb-l-stack md:order-3 md:mb-0">
          <Caption>
            Six lines at most, and only the findings new to this session. With none
            new, nothing is printed.
          </Caption>
        </div>

        <div className="order-4">
          <Caption>
            One sticky comment per pull request, updated in place: the second note
            arrived with the next session on the same branch. A draft stays silent
            until ready_for_review.
          </Caption>
        </div>
      </Split>
    </Section>
  )
}
