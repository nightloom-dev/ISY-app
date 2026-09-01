import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheView, cachedView, etagOf, reportKey } from "../report-cache.js";
import type { ReportViewData } from "../report-view.js";

const view = (id: string): ReportViewData =>
  ({ analysisId: id }) as unknown as ReportViewData;

const session = (id: string, updatedAt: number): { id: string; updatedAt: Date } => ({
  id,
  updatedAt: new Date(updatedAt),
});

test("the key follows the sessions a report was built from", () => {
  const before = reportKey("an1", [session("s1", 1000), session("s2", 2000)]);

  assert.equal(before, reportKey("an1", [session("s1", 1000), session("s2", 2000)]));
  // A session that grew is a different report, however the row is spelled.
  assert.notEqual(before, reportKey("an1", [session("s1", 1000), session("s2", 2001)]));
  assert.notEqual(before, reportKey("an2", [session("s1", 1000), session("s2", 2000)]));

  // Two bodies live under one key, so the tags have to differ.
  assert.notEqual(etagOf("report", before), etagOf("transcript", before));
  assert.equal(etagOf("report", before), etagOf("report", before));
});

test("the cache keeps its cap, dropping the oldest entry", () => {
  for (let n = 0; n < 12; n += 1) cacheView(`cap-${n}`, view(`cap-${n}`));

  assert.equal(cachedView("cap-0"), undefined);
  assert.equal(cachedView("cap-3"), undefined);
  assert.equal(cachedView("cap-11")?.analysisId, "cap-11");
  // The cap is eight, so the last eight of twelve are what survives.
  assert.equal(cachedView("cap-4")?.analysisId, "cap-4");
});
