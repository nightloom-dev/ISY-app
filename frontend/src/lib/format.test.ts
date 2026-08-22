import assert from "node:assert/strict"
import test from "node:test"

import { age, compactDuration, duration, plural, relTime, tokens } from "./format"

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

test("tokens compact to k", () => {
  assert.equal(tokens(128_000), "128k")
  assert.equal(tokens(940), "940")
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
