import assert from "node:assert/strict"
import test from "node:test"

import {
  age,
  ago,
  compactDuration,
  count,
  dayStamp,
  duration,
  durationMs,
  plural,
  relTime,
  usd,
} from "./format"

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

test("ago says just now rather than now ago", () => {
  const now = Date.parse("2026-09-11T12:00:00Z")
  const at = (sec: number) => new Date(now - sec * 1000).toISOString()

  assert.equal(ago(at(5), now), "just now")
  assert.equal(ago(at(600), now), "10m ago")
  assert.equal(ago(at(86_400 * 3), now), "3d ago")
})

test("plural only pluralises above one", () => {
  assert.equal(plural(1, "CRITICAL"), "CRITICAL")
  assert.equal(plural(2, "CRITICAL"), "CRITICALS")
})

test("dayStamp prints a date without a clock, in UTC", () => {
  assert.equal(dayStamp("2026-04-02T09:15:00.000Z"), "April 2, 2026")
  // Pinned zone: an evening in UTC is the next day in half the world, and the
  // server renders this string before the browser does.
  assert.equal(dayStamp("2026-04-02T23:59:59.000Z"), "April 2, 2026")
})

test("usd keeps sub-cent runs visible", () => {
  assert.equal(usd(1.4212), "$1.42")
  assert.equal(usd(1.4212, 4), "$1.4212")
  assert.equal(usd(0, 4), "$0.0000")
})

test("count groups thousands", () => {
  assert.equal(count(0), "0")
  assert.equal(count(1204), "1,204")
})

test("durationMs stays in milliseconds below a second", () => {
  assert.equal(durationMs(0), "0ms")
  assert.equal(durationMs(840), "840ms")
  assert.equal(durationMs(5200), "5s")
  assert.equal(durationMs(100_000), "1m 40s")
})
