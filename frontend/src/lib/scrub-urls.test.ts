import assert from "node:assert/strict"
import test from "node:test"

import { scrubUrls } from "./scrub-urls"

test("scrubUrls keeps the screen and drops what identifies the customer", () => {
  // The capability link: holding the id is holding the report.
  assert.deepEqual(
    scrubUrls({ $current_url: "https://iseeyaai.com/pr/9f3c1a7e-2b44-4d10-bb61-0e5d8c2f4a9d" }),
    { $current_url: "https://iseeyaai.com/pr/[id]" },
  )
  // Query strings name repositories and files on the other two screens.
  assert.deepEqual(scrubUrls({ $pathname: "/history?file=src/queue.ts&repo=acme/api" }), {
    $pathname: "/history",
  })
  // The `$initial_*` copies are caught by the same rule, and the drawer route
  // under a report id is not a way around it.
  assert.deepEqual(
    scrubUrls({
      $initial_current_url: "https://iseeyaai.com/pr/abc123/transcript",
      $referrer: "https://iseeyaai.com/dashboard?repo=acme/api",
    }),
    {
      $initial_current_url: "https://iseeyaai.com/pr/[id]/transcript",
      $referrer: "https://iseeyaai.com/dashboard",
    },
  )
  // Everything that is not a URL is left exactly as the caller sent it.
  assert.deepEqual(scrubUrls({ tier: "pro", $screen_height: 1080, $current_url: null }), {
    tier: "pro",
    $screen_height: 1080,
    $current_url: null,
  })
})
