import { Caption, Claim, Section, Split } from "./chrome"

/**
 * `commands/commit.ts:formatCommit` — prompt is muted, user input is strong,
 * program output is base fg. Replica matches `ISY: 8 new signals…`.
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
            <span className="text-fg">ISY: 8 new signals in this session</span>
            {"\n\n"}
            <span className="text-critical">known_gap</span><span className="text-fg"> · backend/server/src/llm.ts · Model calls fail with 402 in production because llm.ts sends no max_tokens...</span>
            {"\n\n"}
            <span className="text-assumption">unverified_assumption</span><span className="text-fg"> · backend/server/src/github.ts · searchCode in github.ts never ran against the live GitHub API...</span>
            {"\n\n"}
            <span className="text-fg-muted">$</span><span className="text-fg-strong"> isy notes</span>
            {"\n\n"}
            <span className="text-fg">nightloom-dev/cascade-rpc#142 · feature/checkout · 8 notes · https://api.isy.dev/r/9f2c…</span>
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
                <span className="font-semibold text-gh-fg">Known gap</span>
                {" · high · 90% · "}
                <span className="rounded bg-gh-inline-code px-1.5 py-0.5 text-gh-accent">
                  backend/server/src/llm.ts
                </span>
              </p>
              <p className="text-l-caption leading-snug text-gh-fg">
                Model calls fail with 402 in production because llm.ts sends no
                max_tokens and OpenRouter reserves the full 131072-token model ceiling
                against the key&apos;s remaining credit. The output-cap fix never
                landed.
              </p>
              <p className="pt-1 font-mono text-l-code-sm text-gh-fg-muted">
                ▸ Session trail · 5 of 570 steps · 30 Aug 2026 15:15–15:22 UTC
              </p>
              <p className="font-mono text-l-code-sm text-gh-fg-muted">
                ▸ 🤖 Prompt for AI agents
              </p>
            </div>

            <div className="grid gap-1.5">
              <p className="font-mono text-l-code-sm leading-snug text-gh-fg-muted">
                <span className="font-semibold text-gh-fg">Unverified assumption</span>
                {" · medium · 75% · "}
                <span className="rounded bg-gh-inline-code px-1.5 py-0.5 text-gh-accent">
                  backend/server/src/github.ts
                </span>
              </p>
              <p className="text-l-caption leading-snug text-gh-fg">
                searchCode in github.ts never ran against the live GitHub API; nothing
                confirms the undocumented text_matches shape, and a mismatch silently
                empties the context block.
              </p>
              <p className="pt-1 font-mono text-l-code-sm text-gh-fg-muted">
                ▸ Session trail · 5 of 562 steps · 30 Aug 2026 14:46–14:50 UTC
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
            One sticky comment per pull request. A draft stays silent until
            ready_for_review.
          </Caption>
        </div>
      </Split>
    </Section>
  )
}
