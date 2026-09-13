/**
 * Local demo data for looking at the dashboard. Not part of the product and not
 * reachable from it: run by hand, against a throwaway database.
 */
import { prisma } from "../db.js";
import { hashToken } from "../tokens.js";
import type { Signal } from "../stage2.js";

const REPO = "nightloom-dev/isy";
const TOKEN = process.env.SEED_TOKEN ?? "demo-token";

function signal(severity: string, title: string, file: string): Signal {
  return {
    category: "unverified_assumption",
    severity,
    confidence: 0.8,
    title,
    body: title,
    files: [file],
    diffLine: 12,
    anchor: { sessionId: "s", uuid: "u", kind: "tool_use" },
    survivedToDiff: true,
  } as unknown as Signal;
}

const DAY = 24 * 60 * 60 * 1000;

async function main(): Promise<void> {
  const user = await prisma.user.upsert({
    where: { githubId: 1 },
    update: {},
    create: { githubId: 1, githubLogin: "demo" },
  });

  await prisma.apiToken.upsert({
    where: { tokenHash: hashToken(TOKEN) },
    update: {},
    create: { userId: user.id, tokenHash: hashToken(TOKEN) },
  });

  const prs: {
    number: number;
    title: string;
    branch: string;
    signals: Signal[];
    state?: "closed" | "merged";
    ageDays: number;
    durationMin: number;
    agent: string;
    queued?: boolean;
  }[] = [
    {
      number: 218,
      title: "Retry the deep stage on gateway 5xx",
      branch: "feat/cascade-retry",
      agent: "claude",
      ageDays: 0.1,
      durationMin: 22,
      signals: [
        signal("high", "Retry loop has no ceiling", "backend/server/src/llm.ts"),
        signal("high", "Timeout is not reset between attempts", "backend/server/src/llm.ts"),
        signal("low", "Assumed the gateway returns 429 on overload", "backend/server/src/llm.ts"),
      ],
    },
    {
      number: 217,
      title: "Mask absolute paths in trail details",
      branch: "fix/mask-paths",
      agent: "codex",
      ageDays: 0.3,
      durationMin: 14,
      signals: [signal("medium", "Masking runs twice over the same detail", "backend/server/src/mask.ts")],
    },
    {
      number: 216,
      title: "Read .isy.yml from the pull request branch",
      branch: "feat/repo-config-branch",
      agent: "kimi",
      ageDays: 0.9,
      durationMin: 41,
      signals: [
        signal("medium", "Broken YAML silently falls back to defaults", "backend/server/src/repo-config.ts"),
        signal("low", "Assumed Contents API returns base64", "backend/server/src/github.ts"),
      ],
    },
    {
      number: 220,
      title: "Bump prisma to 7.2",
      branch: "chore/bump-prisma",
      agent: "claude",
      ageDays: 0.05,
      durationMin: 4,
      signals: [],
    },
    {
      number: 219,
      title: "Add the support route to the rail",
      branch: "feat/support-route",
      agent: "claude",
      ageDays: 0.4,
      durationMin: 7,
      signals: [],
    },
    {
      number: 221,
      title: "Drop the unused mock module",
      branch: "chore/drop-mocks",
      agent: "codex",
      ageDays: 0.6,
      durationMin: 3,
      signals: [],
    },
    // The archive.
    {
      number: 214,
      title: "Remove the legacy spec from the tree",
      branch: "docs/drop-legacy-spec",
      agent: "claude",
      ageDays: 2,
      durationMin: 12,
      state: "merged",
      signals: [
        signal("medium", "Numbered references now point outside the tree", "AGENTS.md"),
        signal("low", "Assumed no workflow reads the file", ".github/workflows/ci.yml"),
        signal("medium", "Comment references survive unchanged", "backend/server/src/cascade.ts"),
      ],
    },
    {
      number: 211,
      title: "Skip stage 1 above the deep weight floor",
      branch: "feat/deep-weight-floor",
      agent: "kimi",
      ageDays: 3,
      durationMin: 4,
      state: "merged",
      signals: [
        signal("high", "Floor is read once at import time", "backend/server/src/cascade.ts"),
        signal("low", "Assumed weights are additive", "backend/client/src/detectors.ts"),
      ],
    },
    {
      number: 209,
      title: "Landing: section 07 motion budget",
      branch: "feat/landing-motion",
      agent: "claude",
      ageDays: 4,
      durationMin: 55,
      state: "closed",
      signals: [signal("medium", "Reveal replays on back navigation", "frontend/src/components/landing/reveal.tsx")],
    },
    {
      number: 208,
      title: "Fix the port in the compose file",
      branch: "fix/compose-port",
      agent: "codex",
      ageDays: 5,
      durationMin: 2,
      state: "merged",
      signals: [],
    },
    {
      number: 207,
      title: "Add /healthz to the Caddyfile",
      branch: "chore/healthz",
      agent: "claude",
      ageDays: 6,
      durationMin: 3,
      state: "merged",
      signals: [],
    },
    {
      number: 205,
      title: "Typo in the settings copy",
      branch: "docs/settings-typo",
      agent: "claude",
      ageDays: 7,
      durationMin: 1,
      state: "merged",
      signals: [],
    },
  ];

  for (const pr of prs) {
    const endedAt = new Date(Date.now() - pr.ageDays * DAY);
    const startedAt = new Date(endedAt.getTime() - pr.durationMin * 60 * 1000);
    const sessionId = `sess-${pr.number}`;

    const session = await prisma.session.upsert({
      where: { userId_claudeSessionId: { userId: user.id, claudeSessionId: sessionId } },
      update: {},
      create: {
        userId: user.id,
        claudeSessionId: sessionId,
        contentHash: sessionId,
        repoFullName: REPO,
        branch: pr.branch,
        headSha: `sha${pr.number}`,
        recentShas: [],
        agent: pr.agent,
        hasFileEdits: true,
        startedAt,
        endedAt,
        rawPath: `demo/${sessionId}.jsonl`,
        sizeBytes: 1024,
      },
    });

    await prisma.analysis.create({
      data: {
        repoFullName: REPO,
        prNumber: pr.number,
        prHeadSha: `sha${pr.number}`,
        prTitle: pr.title,
        prBranch: pr.branch,
        sessionIds: [session.id],
        stage: "deep",
        outcome: pr.signals.length > 0 ? "published" : "silent",
        signals: pr.signals as unknown as object,
        createdAt: endedAt,
      },
    });

    if (pr.state) {
      await prisma.prState.upsert({
        where: { repoFullName_prNumber: { repoFullName: REPO, prNumber: pr.number } },
        update: { state: pr.state },
        create: { repoFullName: REPO, prNumber: pr.number, state: pr.state, branch: pr.branch },
      });
    }
  }

  console.log(`seeded ${prs.length} pull requests; token: ${TOKEN}`);
}

main().finally(() => prisma.$disconnect());
