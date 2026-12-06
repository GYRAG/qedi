import { fixtureRuleModel } from './ai/fixture-rule';
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devnetChain } from "@qedi/seal/devnet";
import { PORTS, loadKeys } from "@qedi/shared/node";
import { buildApp } from "./app";
import { openDb } from "./db";
import { createRail } from "./rails/rail";
import { tbcMode } from "./rails/provider-config";
import { MOCK_SAVED_CARD } from "./rails/tbc-simulator";
import { mcpShopClient } from "./shops";

const dataDir = fileURLToPath(new URL("../../../data/", import.meta.url));
mkdirSync(dataDir, { recursive: true });

// Receipts are sealed on Solana devnet when `npm run keys` has made the sealer key. Fund it with
// `npm run address -w services/seal`. Without the key, receipts stay unsealed and verify says "pending".
const SEAL_EVERY_MS = 30_000;
let chain;
try {
  // Explicit local rehearsal: no external chain writes or funding prerequisite.
  // Normal startup retains Gari's Devnet sealer.
  if (process.env.QEDI_DEMO_CONFIRMATION !== '1' && process.env.AGENT_MODE !== 'fixture') chain = devnetChain();
} catch (err) {
  console.warn(`Receipts won't be sealed: ${(err as Error).message}`);
}

const { app, bank } = buildApp({
  db: openDb(dataDir + "qedi.db"),
  rail: createRail(),
  ruleModel: process.env.AGENT_MODE === 'fixture' ? fixtureRuleModel : undefined,
  // MOCK: the simulator's one saved card. Real: the card saved through TBC's page (card linking, not built yet).
  savedCard: tbcMode() === "mock" ? { rec_id: MOCK_SAVED_CARD.recId, masked: MOCK_SAVED_CARD.cardMask } : undefined,
  shops: mcpShopClient,
  bankPrivateKey: loadKeys("bank").privateKey,
  shopPublicKey: shop_id => loadKeys(shop_id).publicKey,
  chain,
});
if (chain) setInterval(() => bank.sealNow().catch(err => console.error(`Seal failed, retrying with the next batch: ${(err as Error).message}`)), SEAL_EVERY_MS);
await app.listen({ host: "127.0.0.1", port: PORTS.bank });
