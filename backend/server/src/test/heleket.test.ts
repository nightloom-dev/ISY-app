import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  createInvoice,
  heleketConfig,
  orderData,
  phpJson,
  readOrder,
  signBody,
  verifyNotice,
} from "../heleket.js";

const KEY = "test-payment-key";

test("a body is signed over the JSON PHP writes, slashes escaped", () => {
  const json = phpJson({ url: "https://iseeyaai.com/account", note: "ünï" });
  // PHP with JSON_UNESCAPED_UNICODE: `/` escaped, everything else as is.
  assert.equal(json, '{"url":"https:\\/\\/iseeyaai.com\\/account","note":"ünï"}');
  const base64 = Buffer.from(json, "utf8").toString("base64");
  assert.equal(signBody(json, KEY), createHash("md5").update(base64 + KEY).digest("hex"));
});

test("a notice verifies as the provider sent it, and not once anything in it changed", () => {
  const fields = {
    type: "payment",
    uuid: "62f88b36-a9d5-4fa6-aa26-e040c3dbf26d",
    order_id: "isy_abc",
    amount: "24.00",
    status: "paid",
    url: "https://pay.heleket.com/pay/62f88b36",
    additional_data: orderData("user-1", { item: "pro", term: "month", seats: 1, credits: 0 }),
    is_final: true,
  };
  const sent = JSON.parse(JSON.stringify({ ...fields, sign: signBody(phpJson(fields), KEY) }));
  assert.equal(verifyNotice(sent, KEY), true);

  assert.equal(verifyNotice({ ...sent, amount: "2.40" }, KEY), false);
  assert.equal(verifyNotice({ ...sent, status: "paid_over" }, KEY), false);
  assert.equal(
    verifyNotice({ ...sent, additional_data: orderData("user-2", { item: "pro", term: "year", seats: 1, credits: 0 }) }, KEY),
    false,
  );
  assert.equal(verifyNotice(sent, "another-key"), false);

  // Signed as JavaScript writes JSON, the URL's slashes differ and nothing verifies.
  const unescaped = { ...fields, sign: signBody(JSON.stringify(fields), KEY) };
  assert.equal(verifyNotice(unescaped, KEY), false);

  const { sign: _sign, ...unsigned } = sent;
  for (const junk of [unsigned, undefined, null, "paid", [], { sign: 1 }]) {
    assert.equal(verifyNotice(junk, KEY), false);
  }
});

test("what an invoice buys comes back whole, or not at all", () => {
  const team = { item: "team", term: "year", seats: 100, credits: 0 } as const;
  const data = orderData("cmf0000000000000000000000", team);
  assert.ok(data.length <= 255, "the provider's field holds 255 characters");
  assert.deepEqual(readOrder(data), { userId: "cmf0000000000000000000000", purchase: team });

  for (const junk of [undefined, 5, "", "null", "{", '{"u":"x","i":"free"}', '{"i":"pro"}', '{"u":"","i":"pro"}']) {
    assert.equal(readOrder(junk), undefined, String(junk));
  }
});

test("an invoice goes out signed over the exact bytes it sends", async () => {
  let sent: RequestInit | undefined;
  const provider = (async (_url: string | URL | Request, init?: RequestInit) => {
    sent = init;
    return new Response(
      JSON.stringify({ state: 0, result: { uuid: "u-1", url: "https://pay.heleket.com/pay/u-1" } }),
    );
  }) as typeof fetch;

  const invoice = await createInvoice(
    { merchant: "merchant-1", key: KEY },
    {
      amount: "24.00",
      order_id: "isy_abc",
      url_callback: "https://iseeyaai.com/webhooks/heleket",
      url_return: "https://iseeyaai.com/pricing",
      url_success: "https://iseeyaai.com/account",
      additional_data: "{}",
    },
    provider,
  );
  assert.deepEqual(invoice, { uuid: "u-1", url: "https://pay.heleket.com/pay/u-1" });

  const headers = sent?.headers as Record<string, string>;
  assert.equal(headers.merchant, "merchant-1");
  assert.equal(headers.sign, signBody(String(sent?.body), KEY));
  assert.equal(JSON.parse(String(sent?.body)).currency, "USD");

  const refusing = (async () =>
    new Response(JSON.stringify({ state: 1, message: "Validation error" }), { status: 422 })) as typeof fetch;
  await assert.rejects(
    createInvoice({ merchant: "merchant-1", key: KEY }, { ...JSON.parse(String(sent?.body)) }, refusing),
    /422 Validation error/,
  );
});

test("payments stay off until both halves of the key are there", () => {
  assert.equal(heleketConfig({}), undefined);
  assert.equal(heleketConfig({ HELEKET_MERCHANT_ID: "m" }), undefined);
  assert.equal(heleketConfig({ HELEKET_MERCHANT_ID: "m", HELEKET_PAYMENT_KEY: " " }), undefined);
  assert.deepEqual(heleketConfig({ HELEKET_MERCHANT_ID: " m ", HELEKET_PAYMENT_KEY: "k" }), {
    merchant: "m",
    key: "k",
  });
});
