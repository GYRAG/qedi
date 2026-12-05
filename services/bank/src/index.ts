import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PORTS, loadKeys } from "@qedi/shared/node";
import { buildApp } from "./app";
import { openDb } from "./db";
import { AccountRail } from "./accounts/rail";
import { join } from "node:path";
import { mcpShopClient } from "./shops";

const dataDir = process.env.QEDI_DATA_DIR || fileURLToPath(new URL("../../../data/", import.meta.url));
mkdirSync(dataDir, { recursive: true });

if (process.env.ACCOUNT_PAYMENT_MODE && process.env.ACCOUNT_PAYMENT_MODE !== "simulator") throw new Error("Real account payments are unavailable: request AIS/PIS sandbox access from TBC first");
const rail = new AccountRail();
const { app } = buildApp({
  db: openDb(join(dataDir, "qedi.db")),
  rail,
  shops: mcpShopClient,
  bankPrivateKey: loadKeys("bank").privateKey,
  shopPublicKey: shop_id => loadKeys(shop_id).publicKey,
}, { rail, identity: { agent_id: "agent_demo", public_key: loadKeys("agent_demo").publicKeyB64u } });
console.log("[account-simulator] Bank selects AccountRail; no cards, no real money");
await app.listen({ host: "127.0.0.1", port: PORTS.bank });
