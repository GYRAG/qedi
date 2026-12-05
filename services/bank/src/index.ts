import { fixtureRuleModel } from './ai/fixture-rule';
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PORTS, loadKeys } from "@qedi/shared/node";
import { buildApp } from "./app";
import { openDb } from "./db";
import { createRail } from "./rails/rail";
import { tbcMode } from "./rails/provider-config";
import { MOCK_SAVED_CARD } from "./rails/tbc-simulator";
import { mcpShopClient } from "./shops";

const dataDir = fileURLToPath(new URL("../../../data/", import.meta.url));
mkdirSync(dataDir, { recursive: true });

const { app } = buildApp({
  db: openDb(dataDir + "qedi.db"),
  rail: createRail(),
  ruleModel: process.env.AGENT_MODE === 'fixture' ? fixtureRuleModel : undefined,
  // MOCK: the simulator's one saved card. Real: the card saved through TBC's page (card linking, not built yet).
  savedCard: tbcMode() === "mock" ? { rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } : undefined,
  shops: mcpShopClient,
  bankPrivateKey: loadKeys("bank").privateKey,
  shopPublicKey: shop_id => loadKeys(shop_id).publicKey,
});
await app.listen({ host: "127.0.0.1", port: PORTS.bank });
