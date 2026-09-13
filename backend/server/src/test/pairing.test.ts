import assert from "node:assert/strict";
import { test } from "node:test";
import { createPairingStore, generateUserCode, parseUserCode } from "../pairing.js";

test("a user code is eight unambiguous characters, hyphenated for the eye", () => {
  for (let i = 0; i < 200; i += 1) {
    const code = generateUserCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    // Round trips: what is printed is what a reader can type back.
    assert.equal(parseUserCode(code), code);
  }
});

test("parseUserCode forgives the typing and refuses the guessing", () => {
  assert.equal(parseUserCode("abcd-efgh"), "ABCD-EFGH");
  assert.equal(parseUserCode("ABCDEFGH"), "ABCD-EFGH");
  assert.equal(parseUserCode("  abcdefgh  "), "ABCD-EFGH");

  // `I`, `O`, `0` and `1` are not in the alphabet: a code containing one was
  // mistyped, and normalising it would look up a different pairing.
  assert.equal(parseUserCode("ABCD-EFG0"), undefined);
  assert.equal(parseUserCode("ABCD-EFGI"), undefined);

  assert.equal(parseUserCode("ABCD-EFG"), undefined);
  assert.equal(parseUserCode("ABCD-EFGHJ"), undefined);
  assert.equal(parseUserCode(""), undefined);
  assert.equal(parseUserCode(undefined), undefined);
  assert.equal(parseUserCode(["ABCDEFGH"]), undefined);
});

test("a pairing is pending until the browser claims it, then ready exactly once", () => {
  const store = createPairingStore();
  const pairing = store.open();
  assert.ok(pairing);

  assert.equal(store.pending(pairing.userCode), true);
  assert.deepEqual(store.take(pairing.deviceCode), { status: "pending" });

  assert.equal(store.claim(pairing.userCode, "isy_secret", "octocat"), "claimed");
  assert.equal(store.pending(pairing.userCode), false);

  assert.deepEqual(store.take(pairing.deviceCode), {
    status: "ready",
    token: "isy_secret",
    githubLogin: "octocat",
  });
  // Taken means gone: the key is on the machine that asked, and a second
  // reader would be a second machine.
  assert.deepEqual(store.take(pairing.deviceCode), { status: "unknown" });
});

test("a claimed pairing takes no second key", () => {
  const store = createPairingStore();
  const pairing = store.open()!;

  assert.equal(store.claim(pairing.userCode, "isy_one", "octocat"), "claimed");
  assert.equal(store.claim(pairing.userCode, "isy_two", "octocat"), "taken");
  assert.equal(store.claim("ZZZZ-ZZZZ", "isy_three", "octocat"), "unknown");

  assert.deepEqual(store.take(pairing.deviceCode), {
    status: "ready",
    token: "isy_one",
    githubLogin: "octocat",
  });
});

test("a pairing expires, and expiry frees the code as well as the memory", () => {
  const store = createPairingStore(1000);
  const start = 1_000_000;
  const pairing = store.open(start)!;

  assert.equal(store.pending(pairing.userCode, start + 999), true);
  assert.equal(store.pending(pairing.userCode, start + 1000), false);
  assert.equal(store.claim(pairing.userCode, "isy_late", "octocat", start + 1000), "unknown");
  assert.deepEqual(store.take(pairing.deviceCode, start + 1000), { status: "unknown" });
  assert.equal(store.size(start + 1000), 0);
});

test("the store has a ceiling, and it lifts as pairings expire", () => {
  const store = createPairingStore(1000, 2);
  const start = 1_000_000;

  assert.ok(store.open(start));
  assert.ok(store.open(start));
  // An unauthenticated route may not make us remember an unbounded number of
  // these — the answer is a refusal the CLI falls back from, not more memory.
  assert.equal(store.open(start), undefined);

  assert.ok(store.open(start + 1001));
  assert.equal(store.size(start + 1001), 1);
});
