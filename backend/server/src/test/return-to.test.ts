import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_RETURN_TO, safeReturnTo } from "../return-to.js";

test("safeReturnTo keeps a path and refuses anything a browser could resolve elsewhere", () => {
  // A path with a query is the whole point: it is what the dashboard's filters
  // and a report link look like.
  assert.equal(safeReturnTo("/pr/abc?x=1"), "/pr/abc?x=1");
  assert.equal(safeReturnTo("/dashboard?view=clean&repo=acme%2Fshop"), "/dashboard?view=clean&repo=acme%2Fshop");
  assert.equal(safeReturnTo("/"), "/");

  // Protocol-relative, in both spellings a browser accepts.
  assert.equal(safeReturnTo("//evil.com"), DEFAULT_RETURN_TO);
  assert.equal(safeReturnTo("/\\evil.com"), DEFAULT_RETURN_TO);

  // Absolute, and the scheme that needs no host at all.
  assert.equal(safeReturnTo("https://evil.com"), DEFAULT_RETURN_TO);
  assert.equal(safeReturnTo("javascript:alert(1)"), DEFAULT_RETURN_TO);

  // Longer than the cap, and the empty cases that stand in for "not asked".
  assert.equal(safeReturnTo("/" + "a".repeat(512)), DEFAULT_RETURN_TO);
  assert.equal(safeReturnTo(undefined), DEFAULT_RETURN_TO);
  assert.equal(safeReturnTo(""), DEFAULT_RETURN_TO);

  // A second header line is not a path.
  assert.equal(safeReturnTo("/ok\r\nSet-Cookie: isy_token=stolen"), DEFAULT_RETURN_TO);

  // `?returnTo=a&returnTo=b` reaches the handler as an array, not a string.
  assert.equal(safeReturnTo(["/pr/abc", "//evil.com"]), DEFAULT_RETURN_TO);
});
