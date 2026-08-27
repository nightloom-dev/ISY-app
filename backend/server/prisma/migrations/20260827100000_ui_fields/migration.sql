-- Fields the pipeline never needed and the UI cannot be built without.
--
-- `agent` was detected by the client all along (`detectAgent`) and thrown away
-- at the upload boundary: §4.5 had no field for it. Nullable, because every
-- session already stored arrived without one.
ALTER TABLE "Session" ADD COLUMN "agent" TEXT;

-- The pull request title and head branch come with the `pull_request` webhook
-- event, so caching them here costs nothing and saves the UI a GET /pulls/{n}
-- per row — including for pull requests that have since been closed.
ALTER TABLE "Analysis"
  ADD COLUMN "prTitle" TEXT,
  ADD COLUMN "prBranch" TEXT;
