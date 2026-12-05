// DEV ONLY: fills the demo viewer with one approved 96₾ operation and one 104₾ approval waiting on the customer.
// Run (with `npm run demo` already up, ideally just restarted so the history is clean):  npx tsx dev/seed-demo.ts
// Same flow as e2e/acceptance.test.ts, plus the same hand-off the web app does in confirmRule:
//  1. create the demo rule (100₾ per order, 300₾ a month, food + household, ask when over) with THIS process's agent public key
//  2. give the returned secret to the agent (the secret is never shown in the UI)
//  3. create the two carts through the bank MCP and request payment (96₾ approved, 104₾ pending)
// Note: the bank keeps one active key per rule, so this replaces the mock bank's built-in agk_test key.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadKeys } from "../src/shared-shim.js";
import { signedPaymentRequest } from "../src/payment.js";
import { DEMO_BASKET } from "../../shops/src/catalog.js";

const BANK = process.env.BANK_URL ?? "http://127.0.0.1:4000";
const AGENT = process.env.AGENT_URL ?? "http://127.0.0.1:4200";

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${url}: ${data?.error?.code ?? r.status} ${data?.error?.message ?? ""}`);
  return data;
};

async function bankTool(secret: string, name: string, args: Record<string, unknown>): Promise<any> {
  const c = new Client({ name: "seed-demo", version: "0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BANK}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${secret}` } } }));
  try {
    const r = await c.callTool({ name, arguments: args });
    const parsed = JSON.parse((r.content as { text: string }[])[0].text);
    if (r.isError) throw new Error(`${name}: ${parsed.error?.code} ${parsed.error?.message ?? ""}`);
    return parsed;
  } finally { await c.close(); }
}

async function main() {
  const agentKey = loadKeys("agent_demo");
  const id = await (await fetch(`${AGENT}/identity`)).json().catch(() => null) as { agent_id?: string } | null;
  const agentId = id?.agent_id ?? "agent_demo";

  // 1) the demo rule, as the customer would create it in the app
  const made = await post(`${BANK}/api/rules`, {
    rule: {
      customer_id: "cus_demo", funding: { kind: "tbc_saved_card", rec_id: "rec_demo", masked: "•••• 4417" },
      period: { kind: "month", budget_tetri: 30000 }, per_order_max_tetri: 10000,
      categories: ["food", "household"], shops: ["shop_a"],
      expires_at: new Date(Date.now() + 30 * 864e5).toISOString(), over_limit: "ask",
    },
    agent_id: agentId, agent_public_key: agentKey.publicKeyB64u,
  });
  console.log(`წესი შეიქმნა: ${made.summary}`);

  // 2) hand the secret to the agent, as the app does
  await post(`${AGENT}/key`, { key_id: made.key_id, secret: made.secret }).catch((e) => console.log(`⚠️ აგენტს გასაღები ვერ გადაეცა: ${(e as Error).message}`));

  const secret = made.secret as string;

  // 3a) free delivery → 96₾, approved automatically
  const free = await bankTool(secret, "create_cart", { shop_id: "shop_a", items: DEMO_BASKET, delivery_slot_id: "tomorrow_evening_free" });
  const a = await bankTool(secret, "request_payment", signedPaymentRequest(free) as unknown as Record<string, unknown>);
  console.log(`96₾ (უფასო მიწოდება): ${a.status}${a.reasons?.length ? ` [${a.reasons.join(", ")}]` : ""}`);

  // 3b) paid express delivery → 104₾, over the per-order limit: waits for the customer
  const paid = await bankTool(secret, "create_cart", { shop_id: "shop_a", items: DEMO_BASKET, delivery_slot_id: "today_express" });
  const b = await bankTool(secret, "request_payment", signedPaymentRequest(paid) as unknown as Record<string, unknown>);
  console.log(`104₾ (ფასიანი მიწოდება): ${b.status}${b.reasons?.length ? ` [${b.reasons.join(", ")}]` : ""}`);
  if (b.status !== "pending_approval") { console.log("⚠️ ველოდებოდით pending_approval-ს"); process.exitCode = 1; }
}

main().catch((e) => { console.error("seed-demo failed:", (e as Error).message); process.exit(1); });
