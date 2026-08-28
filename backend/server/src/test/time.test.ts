import assert from "node:assert/strict";
import { test } from "node:test";
import { clockSeconds, daysApart, span, stamp } from "../time.js";

test("durations and dates read the way a person says them", () => {
  assert.equal(span(40_000), "40s");
  assert.equal(span(4 * 60_000), "4m");
  assert.equal(span(80 * 60_000), "1h20");

  assert.equal(stamp("2026-08-18T22:41:07.412Z"), "18 Aug 2026 22:41 UTC");
  assert.equal(clockSeconds("2026-08-18T22:41:07.412Z"), "22:41:07");

  // A transcript that carried no usable time leaves the field out entirely,
  // rather than printing a 1970 date.
  assert.equal(stamp("nonsense"), undefined);
  assert.equal(stamp(undefined), undefined);

  // Two seconds apart and still a different day: what the day marker is for.
  assert.equal(daysApart("2026-08-18T23:59:59Z", "2026-08-19T00:00:01Z"), 1);
  assert.equal(daysApart("2026-08-18T00:00:01Z", "2026-08-18T23:59:59Z"), 0);
});
