import assert from "node:assert/strict"
import test from "node:test"
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

import { ReportView } from "@/components/report-view"

const page = (props: Pick<Parameters<typeof ReportView>[0], "friction" | "noVerdict" | "sessions">) =>
  renderToStaticMarkup(
    // The breadcrumb's switcher asks for the router on render; nothing here navigates.
    createElement(
      AppRouterContext.Provider,
      { value: {} as never },
      createElement(ReportView, {
        pr: { title: "A change", repo: "acme/api", number: 7, url: "https://github.com/acme/api/pull/7" },
        breadcrumbRepo: "api",
        analysisId: "a1",
        switcherItems: [],
        now: 0,
        ...props,
      })
    )
  )

const SESSION = {
  id: "s1",
  index: 1,
  startedAt: "2026-10-30T12:00:00.000Z",
  durationSec: 60,
  endedAtSec: 60,
  agent: "claude-code" as const,
  items: [],
}

test("a run with no verdict says what stopped it and prints no score", () => {
  const html = page({ friction: null, noVerdict: "error", sessions: [SESSION] })

  assert.match(html, /The run failed before it reached a verdict/)
  assert.match(html, /NO VERDICT/)
  assert.doesNotMatch(html, /role="meter"/)
  assert.doesNotMatch(html, /CLEAN/)
  // Zero of every severity would read as a clean result too.
  assert.doesNotMatch(html, /Filters/)
  // The section stays, so the page names what the comment counted.
  assert.match(html, /Session 1/)
})

test("an empty feed does not vouch for the agent", () => {
  const html = page({
    friction: { score: 1, iterations: 0, durationSec: 0 },
    noVerdict: null,
    sessions: [SESSION],
  })

  assert.match(html, /role="meter"/)
  assert.match(html, /Filters/)
  assert.doesNotMatch(html, /direct path|Nothing to analyze/)
})
