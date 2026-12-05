import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { RuleGrant } from "@qedi/shared";
import { hashOf } from "@qedi/shared/node";
import { grantHash } from "./hash";

test("the browser's grant hash equals shared's sha256Hex(canonical(grant))", async () => {
  const grant: RuleGrant = {
    rule: {
      id: "rule_1",
      customer_id: "cus_demo",
      funding: { kind: "tbc_saved_card", rec_id: "rec_••••", masked: "•••• 4417" },
      period: { kind: "month", budget_tetri: 30_000 },
      per_order_max_tetri: 10_000,
      categories: ["food", "pharmacy"],
      shops: ["shop_a", "shop_b"],
      expires_at: "2027-01-04T10:00:00.000Z",
      over_limit: "ask",
      created_at: "2026-12-05T10:00:00.000Z",
    },
    agent_id: "agent_demo",
    agent_public_key: "MOCK_PUBLIC_KEY",
  };
  assert.equal(await grantHash(grant), hashOf(grant));
});
