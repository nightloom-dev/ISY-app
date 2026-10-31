import assert from "node:assert/strict"
import test from "node:test"

import { VERDICT_HINT, parseConnectCode } from "./isy"

test("parseConnectCode forgives the typing and refuses everything else", () => {
  // What `isy init` prints, and what a reader might retype in its place.
  assert.equal(parseConnectCode("ABCD-EFGH"), "ABCD-EFGH")
  assert.equal(parseConnectCode("abcd-efgh"), "ABCD-EFGH")
  assert.equal(parseConnectCode("abcdefgh"), "ABCD-EFGH")

  // The query string is the open half of this page's URL. Nothing that is not
  // a code reaches the screen or the `returnTo` a sign-in carries.
  assert.equal(parseConnectCode("<script>"), null)
  assert.equal(parseConnectCode("ABCD-EFG"), null)
  assert.equal(parseConnectCode("ABCD EFGH"), null)
  assert.equal(parseConnectCode(""), null)
  assert.equal(parseConnectCode(undefined), null)
  // `?connect=a&connect=b` arrives as an array.
  assert.equal(parseConnectCode(["ABCDEFGH", "ZZZZZZZZ"]), null)
})

test("the no-session hint holds for every way a run ends up with none", () => {
  // None uploaded, one that only read, and an older run's file lost after it matched:
  // that last row's comment still counts the session, so "none matched" would call it wrong.
  assert.match(VERDICT_HINT.no_sessions, /matched or read/)
  assert.match(VERDICT_HINT.no_sessions, /edited files/)
})
