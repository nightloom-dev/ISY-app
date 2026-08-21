-- One row per session instead of one per version.
--
-- The old key was (claudeSessionId, contentHash), which was right while a
-- session uploaded once at SessionEnd. Uploading on every commit makes the same
-- session arrive repeatedly as it grows, and a new hash each time meant a new
-- row: the same records stored, matched and analysed several times over.
--
-- Collapse the existing duplicates first, keeping the newest version of each
-- session. `id` is a cuid and therefore time-ordered, which settles rows that
-- share an endedAt.
DELETE FROM "Session" a
USING "Session" b
WHERE a."userId" = b."userId"
  AND a."claudeSessionId" = b."claudeSessionId"
  AND (
    a."endedAt" < b."endedAt"
    OR (a."endedAt" = b."endedAt" AND a."createdAt" < b."createdAt")
    OR (a."endedAt" = b."endedAt" AND a."createdAt" = b."createdAt" AND a."id" < b."id")
  );

DROP INDEX "Session_claudeSessionId_contentHash_key";

ALTER TABLE "Session"
  ADD COLUMN "commits" JSONB,
  ADD COLUMN "candidates" JSONB,
  ADD COLUMN "candidateHash" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- userId is part of the key: session ids come from the CLI, not from us, and
-- two users must never be able to collide into each other's row.
CREATE UNIQUE INDEX "Session_userId_claudeSessionId_key"
  ON "Session"("userId", "claudeSessionId");

-- Lets a run skip both model stages when the heuristics found exactly what the
-- last successful run for this pull request already reasoned about.
ALTER TABLE "Analysis" ADD COLUMN "candidateHash" TEXT;
