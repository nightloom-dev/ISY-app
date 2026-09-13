/**
 * What a run costs at a given model price, for pricing a credit.
 *
 *   npm run costs -w isy-server                          # Muse Spark 1.3, standard
 *   npm run costs -w isy-server -- --in 0.10 --out 0.20  # the contributor tier
 *   npm run costs -w isy-server -- --since 2026-08-01
 *
 * Cost is recomputed from `tokensIn`/`tokensOut`, never read off `Analysis.costUsd`:
 * that column is 0 for every model missing from `llm.ts:PRICE_PER_MTOK`, and the
 * point of the measurement is to price a model the table does not know yet.
 * Read-only. In production: `docker compose -f /opt/isy/docker-compose.prod.yml exec backend npm run costs -w isy-server`.
 */
import "dotenv/config";
import { prisma } from "../db.js";

const flag = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? fallback : Number(process.argv[at + 1]);
};

async function main(): Promise<void> {
  const at = process.argv.indexOf("--since");
  const from = at === -1 ? new Date(0) : new Date(process.argv[at + 1]!);
  // Meta Muse Spark 1.3, standard tier, USD per million tokens.
  const [pin, pout] = [flag("in", 1.25), flag("out", 4.25)];
  console.log(`Analysis rows since ${from.toISOString().slice(0, 10)}, priced at $${pin}/$${pout} per Mtok\n`);

  console.log("one run that called a model");
  console.table(await prisma.$queryRaw`
    WITH run AS (
      SELECT stage, outcome, "tokensIn", "tokensOut",
             ("tokensIn" * ${pin}::float8 + "tokensOut" * ${pout}::float8) / 1000000 AS usd
      FROM "Analysis"
      WHERE "createdAt" >= ${from} AND coalesce("tokensIn", 0) + coalesce("tokensOut", 0) > 0)
    SELECT stage,
           count(*)::int AS runs,
           round(avg("tokensIn"))::int AS tok_in,
           round(avg("tokensOut"))::int AS tok_out,
           round(avg(usd)::numeric, 4) AS mean,
           round(percentile_cont(0.5) WITHIN GROUP (ORDER BY usd)::numeric, 4) AS median,
           round(percentile_cont(0.9) WITHIN GROUP (ORDER BY usd)::numeric, 4) AS p90,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY usd)::numeric, 4) AS p95,
           round(max(usd)::numeric, 4) AS max,
           round(sum(usd)::numeric, 2) AS total
    FROM run GROUP BY ROLLUP(stage) ORDER BY stage NULLS LAST`);

  console.log("\nruns per PR (paid = the ones that called a model, i.e. what a credit pays for)");
  console.table(await prisma.$queryRaw`
    SELECT runs, paid, count(*)::int AS prs
    FROM (SELECT "repoFullName", "prNumber",
                 count(*)::int AS runs,
                 count(*) FILTER (WHERE coalesce("tokensIn", 0) > 0)::int AS paid
          FROM "Analysis" WHERE "createdAt" >= ${from}
          GROUP BY 1, 2) AS per_pr
    GROUP BY runs, paid ORDER BY runs, paid`);

  console.log("\nper month");
  console.table(await prisma.$queryRaw`
    SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS month,
           count(DISTINCT ("repoFullName" || '#' || "prNumber"))::int AS prs,
           count(*)::int AS runs,
           count(*) FILTER (WHERE coalesce("tokensIn", 0) > 0)::int AS paid_runs,
           round((sum("tokensIn" * ${pin}::float8 + "tokensOut" * ${pout}::float8) / 1000000)::numeric, 2) AS usd
    FROM "Analysis" WHERE "createdAt" >= ${from}
    GROUP BY 1 ORDER BY 1`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
