import type { FastifyInstance } from "fastify";
import { authenticate, requireAdmin } from "../auth.js";
import { creditBalance } from "../billing.js";
import type { CodeSpec, RedeemRefusal } from "../codes.js";
import { issueCode, redeemCode } from "../codes.js";
import { prisma } from "../db.js";
import { createRateLimiter } from "../tokens.js";

/**
 * Redeeming a code, and — behind the admin role — minting one.
 *
 * The two halves are one file because they are one table, and because the
 * asymmetry between them is the point: anybody signed in may type a code, and
 * only an account somebody gave the role on the server may create one
 * (`auth.ts:requireAdmin`). The issuer is never a parameter — it is taken from
 * the token — so a code row always names an account that was allowed to mint
 * it.
 */

/**
 * A code is a lookup key, not a password, and fifty bits of Crockford is not
 * something a rate limiter has to defend (`codes.ts`). This is here for the
 * other shape of guessing: short campaign codes an advert made public, which
 * are as long as marketing wanted them to be.
 *
 * ponytail: per process and per account, like every other limiter here
 * (`tokens.ts`). A campaign code worth farming would need it in Postgres.
 */
const redeemLimit = createRateLimiter(20, 60 * 60 * 1000);

/** What the reader is told, in their terms rather than the ledger's. */
const REFUSAL: Record<RedeemRefusal, string> = {
  unknown: "that code does not exist",
  revoked: "that code has been withdrawn",
  expired: "that code has expired",
  exhausted: "that code has been fully claimed",
  own: "that is your own code — share it instead",
  already: "you have already redeemed that code",
};

export async function registerCodeRoutes(app: FastifyInstance): Promise<void> {
  /**
   * The referral a new account arrives with is not redeemed here at all — it is
   * redeemed by the callback that created the account (`routes/auth.ts`),
   * because the account it credits does not exist until that callback runs.
   */
  app.post<{ Body: { code?: unknown } }>(
    "/api/v1/codes/redeem",
    { onRequest: authenticate },
    async (request, reply) => {
      const userId = request.auth!.userId;
      if (!redeemLimit(userId)) {
        return reply.code(429).send({ error: "too many codes tried, wait an hour" });
      }

      const result = await redeemCode(userId, String(request.body?.code ?? ""));
      if (result.refusal) return reply.code(400).send({ error: REFUSAL[result.refusal] });
      if (result.conflict) return reply.code(409).send({ error: result.conflict });

      return {
        award: result.award,
        // The balance the screen should now show. Credits are the only thing a
        // code can change that another endpoint is already printing.
        credits: await creditBalance([userId]),
      };
    },
  );

  app.post<{ Body: Partial<CodeSpec> }>(
    "/api/v1/admin/codes",
    { onRequest: [authenticate, requireAdmin] },
    async (request, reply) => {
      const body = request.body ?? {};
      const result = await issueCode(request.auth!.userId, {
        code: typeof body.code === "string" ? body.code : undefined,
        grant: body.grant === "plan" ? "plan" : "credits",
        credits: body.credits,
        plan: body.plan,
        days: body.days,
        maxRedemptions: body.maxRedemptions,
        expiresInDays: body.expiresInDays,
        note: body.note,
      });
      if (result.error) return reply.code(400).send({ error: result.error });
      request.log.info(
        { admin: request.auth!.githubLogin, code: result.code },
        "issued a promotional code",
      );
      return { code: result.code };
    },
  );

  /** The campaign codes, newest first, with what each has actually been worth. */
  app.get(
    "/api/v1/admin/codes",
    { onRequest: [authenticate, requireAdmin] },
    async () => {
      const codes = await prisma.promoCode.findMany({
        where: { kind: "promo" },
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          createdBy: { select: { githubLogin: true } },
          _count: { select: { redemptions: true } },
        },
      });

      return {
        codes: codes.map((code) => ({
          code: code.code,
          grant: code.grant,
          credits: code.credits,
          plan: code.plan,
          days: code.days,
          redeemed: code._count.redemptions,
          maxRedemptions: code.maxRedemptions,
          expiresAt: code.expiresAt?.toISOString() ?? null,
          revokedAt: code.revokedAt?.toISOString() ?? null,
          issuedBy: code.createdBy.githubLogin,
          note: code.note,
          createdAt: code.createdAt.toISOString(),
        })),
      };
    },
  );
}
