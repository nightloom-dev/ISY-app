import type { FastifyInstance } from "fastify";
import { PLANS, effectiveTier, parsePurchase, purchasePrice } from "../account.js";
import type { Purchase } from "../account.js";
import { authenticate } from "../auth.js";
import { accountFor, applyPurchase, planRefusal } from "../billing.js";
import { prisma } from "../db.js";
import { createInvoice, heleketConfig, orderData, readOrder, verifyNotice } from "../heleket.js";
import { createRateLimiter, randomId } from "../tokens.js";
import { webBaseUrl } from "./auth.js";

/**
 * Paying: a checkout that asks the provider for an invoice, and the webhook the
 * provider calls once it is paid.
 *
 * Nothing about money comes from the browser. The body names what to buy, the
 * price is computed here (`account.ts:purchasePrice`), and what the payment
 * buys travels to the webhook inside the invoice (`heleket.ts:orderData`),
 * signed by the provider along with the rest of the notice.
 *
 * There is no recurring charge: a crypto invoice is paid once, so a month or a
 * year is bought up front and simply ends (`account.ts:effectiveTier`).
 */

/**
 * An invoice costs nothing to open, but each one is a call to the provider on
 * our merchant account. ponytail: per process, like every limiter here.
 */
const checkoutLimit = createRateLimiter(20, 60 * 60 * 1000);

/** A notice is a flat object of a few dozen short fields. */
const NOTICE_BODY_BYTES = 64 * 1024;

const OFF = "payments are not switched on on this server";

/**
 * Why this account may not buy this, or nothing. A purchase that would change
 * nothing the account can see, or take away what it already paid for, is
 * refused before money moves, not after.
 */
async function refusal(userId: string, purchase: Purchase): Promise<string | undefined> {
  if (purchase.item === "credits") {
    // Credits are spent only on a plan that holds them (`billing.ts:checkQuota`).
    const { tier } = await accountFor(userId);
    return PLANS[tier].credits ? undefined : "credits are spent only on a paid plan — choose a plan first";
  }
  // A personal plan under a running seat, or over another plan's running term,
  // would cost days the account already has (`billing.ts:planRefusal`).
  if (purchase.item !== "team") return planRefusal(userId, purchase.item);
  // Seats are the owner's to renew: a member paying would be moved out of the
  // team they sit in (`billing.ts:extendWorkspace`). A lapsed seat is gone.
  const seat = await prisma.membership.findUnique({
    where: { userId },
    select: { role: true, workspace: { select: { plan: true, renewsAt: true } } },
  });
  if (!seat || effectiveTier(seat.workspace.plan, seat.workspace.renewsAt, new Date()) === "free") {
    return undefined;
  }
  return seat.role === "owner" ? undefined : "this account holds a team seat, and the team's owner renews it";
}

export async function registerBillingRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/v1/billing/checkout", { onRequest: authenticate }, async (request, reply) => {
    const config = heleketConfig();
    const apiBase = process.env.PUBLIC_BASE_URL?.replace(/\/+$/, "");
    if (!config || !apiBase) return reply.code(503).send({ error: OFF });

    const userId = request.auth!.userId;
    if (!checkoutLimit(userId)) {
      return reply.code(429).send({ error: "too many checkouts opened, wait an hour" });
    }
    const purchase = parsePurchase(request.body);
    if (!purchase) return reply.code(400).send({ error: "that is not something on sale" });
    const refused = await refusal(userId, purchase);
    if (refused) return reply.code(409).send({ error: refused });

    const orderId = `isy_${randomId()}`;
    const web = webBaseUrl();
    try {
      const invoice = await createInvoice(config, {
        amount: purchasePrice(purchase).toFixed(2),
        order_id: orderId,
        url_callback: `${apiBase}/webhooks/heleket`,
        url_return: `${web}/pricing`,
        url_success: `${web}/account`,
        additional_data: orderData(userId, purchase),
      });
      request.log.info({ orderId, invoice: invoice.uuid, purchase }, "opened an invoice");
      return { url: invoice.url };
    } catch (cause) {
      request.log.error({ err: cause, orderId }, "the payment provider refused an invoice");
      return reply
        .code(502)
        .send({ error: "the payment provider did not open an invoice, try again in a minute" });
    }
  });

  app.post("/webhooks/heleket", { bodyLimit: NOTICE_BODY_BYTES }, async (request, reply) => {
    const config = heleketConfig();
    if (!config) return reply.code(503).send({ error: OFF });

    const notice = request.body;
    if (!verifyNotice(notice, config.key)) {
      return reply.code(401).send({ error: "signature does not match" });
    }

    // Everything else is a step on the way (`confirm_check`) or a way of not
    // paying (`cancel`, `fail`), and none of it moves anything. 200 all the
    // same: the provider resends whatever is not acknowledged.
    if (notice.status !== "paid" && notice.status !== "paid_over") {
      if (notice.status === "wrong_amount") {
        request.log.warn(
          { orderId: notice.order_id, paidUsd: notice.payment_amount_usd },
          "an invoice was underpaid past the tolerance",
        );
      }
      return { ok: true };
    }

    // A paid notice this server cannot apply is logged, not refused: the next
    // delivery would read no better, and the log is where a person picks it up.
    const order = readOrder(notice.additional_data);
    if (!order || typeof notice.uuid !== "string") {
      request.log.error({ orderId: notice.order_id, invoice: notice.uuid }, "a paid invoice names no purchase");
      return { ok: true };
    }
    const buyer = await prisma.user.findUnique({ where: { id: order.userId }, select: { id: true } });
    if (!buyer) {
      request.log.error({ orderId: notice.order_id, invoice: notice.uuid }, "a paid invoice names no account");
      return { ok: true };
    }
    if (Number(notice.amount) !== purchasePrice(order.purchase)) {
      // Prices changed between the invoice and the payment. It is sold at the
      // invoice's price; the ledger records today's.
      request.log.warn({ orderId: notice.order_id, amount: notice.amount }, "an invoice's amount is not today's price");
    }

    const applied = await applyPurchase(order.userId, order.purchase, notice.uuid);
    request.log.info(
      { orderId: notice.order_id, invoice: notice.uuid, purchase: order.purchase, ...applied },
      applied.duplicate ? "a payment notice arrived again" : "applied a payment",
    );
    return { ok: true };
  });
}
