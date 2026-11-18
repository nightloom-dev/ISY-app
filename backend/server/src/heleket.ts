import { createHash, timingSafeEqual } from "node:crypto";
import { parsePurchase } from "./account.js";
import type { Purchase } from "./account.js";

/**
 * Heleket, the payment provider: an invoice out, a signed notice back.
 *
 * Both directions are signed the same way — md5 of the base64 of the JSON body
 * followed by the merchant's payment key — over the JSON PHP's `json_encode`
 * writes, which escapes every `/`. `JSON.stringify` does not, so a notice
 * carrying a URL would never verify without `phpJson`.
 *
 * Only the payment key lives on the server. The payout key moves money out of
 * the account and nothing here needs to: withdrawals are made by hand in the
 * provider's dashboard.
 */

// The .hk host is the provider's own alternate: api.heleket.com stopped being
// reachable and Heleket told merchants to switch integrations over to this one.
const INVOICE_URL = "https://api.heleket.hk/v1/payment";
const TIMEOUT_MS = 15_000;

export interface HeleketConfig {
  merchant: string;
  key: string;
}

/** Both halves or nothing: a server without them sells nothing rather than half-works. */
export function heleketConfig(env: NodeJS.ProcessEnv = process.env): HeleketConfig | undefined {
  const merchant = env.HELEKET_MERCHANT_ID?.trim();
  const key = env.HELEKET_PAYMENT_KEY?.trim();
  return merchant && key ? { merchant, key } : undefined;
}

export function phpJson(value: unknown): string {
  return JSON.stringify(value).replace(/\//g, "\\/");
}

export function signBody(json: string, key: string): string {
  return createHash("md5")
    .update(Buffer.from(json, "utf8").toString("base64") + key)
    .digest("hex");
}

export interface Invoice {
  /** USD, two decimals. */
  amount: string;
  order_id: string;
  url_callback: string;
  url_return: string;
  url_success: string;
  /** Signed back to us on every notice: what the payment buys (`orderData`). */
  additional_data: string;
}

/** Opens an invoice and returns the page the buyer pays on. */
export async function createInvoice(
  config: HeleketConfig,
  invoice: Invoice,
  fetchImpl: typeof fetch = fetch,
): Promise<{ uuid: string; url: string }> {
  // Escaped like a notice, so the bytes signed are the bytes a PHP server
  // would re-encode if it checks the decoded body rather than the raw one.
  const body = phpJson({
    currency: "USD",
    // A wallet that sends a network fee short still bought the plan: up to 1%
    // under the invoice counts as paid rather than `wrong_amount`.
    accuracy_payment_percent: 1,
    ...invoice,
  });
  const response = await fetchImpl(INVOICE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      merchant: config.merchant,
      sign: signBody(body, config.key),
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const answer = (await response.json().catch(() => undefined)) as
    | { state?: number; message?: string; result?: { uuid?: string; url?: string } }
    | undefined;
  const uuid = answer?.result?.uuid;
  const url = answer?.result?.url;
  if (!response.ok || answer?.state !== 0 || !uuid || !url) {
    throw new Error(`heleket refused the invoice: ${response.status} ${answer?.message ?? ""}`.trim());
  }
  return { uuid, url };
}

/** A payment notice whose signature held. Only the fields this server reads are named. */
export interface HeleketNotice {
  uuid?: unknown;
  order_id?: unknown;
  status?: unknown;
  amount?: unknown;
  payment_amount_usd?: unknown;
  additional_data?: unknown;
  [field: string]: unknown;
}

/**
 * Whether a notice is the provider's. The signature is over every other field
 * as the provider encoded it; parsing and re-encoding keeps their order, since
 * none of the keys is numeric.
 */
export function verifyNotice(body: unknown, key: string): body is HeleketNotice {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const { sign, ...signed } = body as Record<string, unknown>;
  if (typeof sign !== "string") return false;
  const expected = Buffer.from(signBody(phpJson(signed), key));
  const given = Buffer.from(sign);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * What a payment buys, carried inside the invoice. Short keys, because the
 * field holds 255 characters; the provider signs it back to us with the rest
 * of the notice, so nothing between the checkout and the webhook can change it.
 */
export function orderData(userId: string, purchase: Purchase): string {
  return JSON.stringify({
    u: userId,
    i: purchase.item,
    t: purchase.term,
    s: purchase.seats,
    c: purchase.credits,
  });
}

export function readOrder(raw: unknown): { userId: string; purchase: Purchase } | undefined {
  if (typeof raw !== "string") return undefined;
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(raw) as Record<string, unknown> | null;
  } catch {
    return undefined;
  }
  if (typeof data?.u !== "string" || data.u.length === 0) return undefined;
  const purchase = parsePurchase({ item: data.i, term: data.t, seats: data.s, credits: data.c });
  return purchase && { userId: data.u, purchase };
}
