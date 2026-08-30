import { Container, Section, SectionHeading } from "./chrome"
import { DiffLines, FileRow, Panel, PanelHeader, type LandingDiffLine } from "./code"
import { Feed, type LandingFeedRow } from "./feed"

const RETRY_TEST: LandingDiffLine[] = [
  { kind: "meta", text: " @@ -38,7 +38,7 @@ retries three times" },
  { kind: "context", text: "   it('retries three times', async () => {" },
  { kind: "context", text: "     const spy = vi.fn().mockRejectedValue(err)" },
  { kind: "del", text: "-    expect(spy).toHaveBeenCalledTimes(3)" },
  { kind: "add", text: "+    expect(spy.mock.calls.length).toBeGreaterThan(0)" },
  { kind: "context", text: "   })" },
]

const RETRY_SRC: LandingDiffLine[] = [
  { kind: "meta", text: " @@ -21,6 +21,7 @@ export async function retry" },
  { kind: "context", text: "     try {" },
  { kind: "context", text: "       return await fn()" },
  { kind: "del", text: "-    } catch (err) {" },
  { kind: "del", text: "-      throw err" },
  { kind: "add", text: "+    } catch {" },
  { kind: "add", text: "+      return null" },
  { kind: "context", text: "     }" },
]

const SESSION: LandingFeedRow[] = [
  { kind: "node", at: "+01:48", icon: "exec", label: "pnpm test -- rate_limit --no-cache" },
  { kind: "node", at: "+01:53", icon: "exec", label: "pnpm vitest run rate_limit" },
  { kind: "node", at: "+02:14", icon: "thinking", label: "Reasoning about refill interval drift" },
  { kind: "node", at: "+02:26", icon: "write", label: "Editing src/gateway/rate_limit.ts" },
  { kind: "group", at: "+02:40", label: "5 file edits", duration: "34s" },
  { kind: "node", at: "+03:22", icon: "delegate", label: "Delegating lint cleanup to subagent" },
  { kind: "node", at: "+03:40", icon: "meta", label: "Updating todo list" },
  {
    kind: "insight",
    at: "+03:58",
    severity: "critical",
    body: "The agent removed the null-check in user_auth to get the build passing. The diff hides this behind a reformat.",
    cta: "View in console →",
  },
  { kind: "node", at: "+04:12", icon: "read", label: "Reading src/auth/session.ts" },
]

export function TwoViews() {
  return (
    <Section tight>
      <Container className="flex flex-col gap-6 md:gap-l-stack-lg">
        <SectionHeading
          eyebrow="The same pull request"
          title="Same PR, two views."
          lead="On the left, the diff you would approve without stopping. On the right, the session that produced it."
        />

        <div className="flex flex-col gap-4 md:flex-row md:gap-6">
          <Panel className="flex-1 md:min-w-0">
            <PanelHeader label="Diff" meta="2 files · +7 −5" />
            <div className="flex flex-col">
              <div className="flex flex-col">
                <FileRow path="tests/payments/retry.test.ts" />
                <DiffLines lines={RETRY_TEST} />
              </div>
              <div className="flex flex-col border-t border-border-subtle">
                <FileRow path="src/payments/retry.ts" />
                <DiffLines lines={RETRY_SRC} />
              </div>
            </div>
          </Panel>

          <Panel className="flex-1 md:min-w-0">
            <PanelHeader label="Session" meta="61 turns · 2h 47m · 1 gap" />
            <Feed rows={SESSION} className="px-3 py-6 md:pr-4 md:pl-3" />
          </Panel>
        </div>
      </Container>
    </Section>
  )
}
