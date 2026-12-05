import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync } from "node:crypto";
import { publicKeyToB64u, sign, verify } from "./sign";
import type { Domain } from "./types";

test("Ed25519 verification binds the canonical payload and domain to the key", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const domain = "qedi/cart/v1";
  const payload = { qty: 2, unit_price_tetri: 300 };
  const signed = sign(domain, payload, "shop_a", privateKey);

  assert.equal(verify(signed, domain, publicKey), true);
  assert.equal(verify(signed, domain, publicKeyToB64u(publicKey)), true);
  assert.equal(verify({ ...signed, payload: { ...payload, qty: 3 } }, domain, publicKey), false);
  assert.equal(verify({ ...signed, payload: { unit_price_tetri: 300, qty: 2 } }, domain, publicKey), true);
  const otherDomain = "qedi/receipt/v1";
  assert.equal(verify({ ...signed, domain: otherDomain }, otherDomain, publicKey), false);
  assert.equal(verify(signed, otherDomain, publicKey), false);
  const unknown = "qedi/unknown/v1" as Domain;
  assert.equal(verify(sign(unknown, payload, "shop_a", privateKey), unknown, publicKey), false);
  assert.equal(verify(signed, domain, generateKeyPairSync("ed25519").publicKey), false);
  assert.equal(verify({ ...signed, sig: "garbage" }, domain, publicKey), false);
  assert.equal(verify({ ...signed, sig: signed.sig + "!" }, domain, publicKey), false);
  assert.equal(verify(signed, domain, "garbage"), false);
});
