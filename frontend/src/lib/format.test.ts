import assert from "node:assert/strict"
import test from "node:test"

import { age, compactDuration, duration, plural, relTime } from "./format"

test("relTime switches format at one hour", () => {
  assert.equal(relTime(0), "+00:00")
  assert.equal(relTime(252), "+04:12")
  assert.equal(relTime(3600), "+1:00:00")
  assert.equal(relTime(3852), "+1:04:12")
})

test("durations render in their own column formats", () => {
  assert.equal(duration(12), "12s")
  assert.equal(duration(252), "4m 12s")
  assert.equal(compactDuration(252), "4m12s")
  assert.equal(compactDuration(663), "11m03s")
})

test("durations climb to hours and days instead of counting minutes forever", () => {
  // The boundaries, where an off-by-one would show up first.
  assert.equal(duration(3599), "59m 59s")
  assert.equal(duration(3600), "1h 00m")
  assert.equal(duration(86_399), "23h 59m")
  assert.equal(duration(86_400), "1d 00h")

  assert.equal(compactDuration(3600), "1h00m")
  assert.equal(compactDuration(4260), "1h11m")
  assert.equal(compactDuration(86_400), "1d00h")

  // The week-long session that printed `10322m31s` in the logbook column.
  assert.equal(compactDuration(619_351), "7d04h")
  assert.equal(duration(619_351), "7d 04h")
})

test("age buckets", () => {
  const now = Date.UTC(2026, 7, 22, 12, 0, 0)
  const ago = (ms: number) => new Date(now - ms).toISOString()
  assert.equal(age(ago(20_000), now), "now")
  assert.equal(age(ago(12 * 60_000), now), "12m")
  assert.equal(age(ago(2 * 3_600_000), now), "2h")
  assert.equal(age(ago(3 * 86_400_000), now), "3d")
  assert.equal(age(ago(14 * 86_400_000), now), "2w")
})

test("plural only pluralises above one", () => {
  assert.equal(plural(1, "CRITICAL"), "CRITICAL")
  assert.equal(plural(2, "CRITICAL"), "CRITICALS")
})
