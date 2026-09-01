import { createHash } from "node:crypto";

import type { ReportViewData } from "./report-view.js";

/**
 * Built report views, kept by the state they were built from.
 *
 * Building one reads every transcript off the disk and parses it, which is half
 * a second the reader pays per request — and the page and its drawer are two
 * requests over the same data (`routes/reports.ts`). An `Analysis` row is only
 * ever created, never updated, so the only thing that can change under a report
 * is a session growing: the key carries both.
 *
 * ponytail: a Map with a hard cap, evicting the oldest entry rather than the
 * least used. Reports being read at any moment are a handful; reach for an LRU
 * if that stops being true.
 */
const CACHE_MAX = 8;
const views = new Map<string, ReportViewData>();

/** What a view was built from. Same string, same bytes — so it is the ETag too. */
export function reportKey(
  analysisId: string,
  sessions: readonly { id: string; updatedAt: Date }[],
): string {
  return [analysisId, ...sessions.map((s) => `${s.id}:${s.updatedAt.getTime()}`)].join("|");
}

/** Quoted, and prefixed by route: two bodies under one key need two tags. */
export function etagOf(prefix: string, key: string): string {
  return `"${prefix}-${createHash("sha1").update(key).digest("base64url")}"`;
}

export function cachedView(key: string): ReportViewData | undefined {
  return views.get(key);
}

export function cacheView(key: string, view: ReportViewData): void {
  views.set(key, view);
  for (const oldest of views.keys()) {
    if (views.size <= CACHE_MAX) break;
    views.delete(oldest);
  }
}
