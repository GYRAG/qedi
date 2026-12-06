import { fixtureRuleModel } from './ai/fixture-rule';
import { claudeFilterModel, type FilterModel } from "./ai/shop-filter";
import { claudeDisputeModel, explainDispute, type DisputeModel } from "./ai/dispute-agent";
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

// QEDI_SHOP_FILTER: "on" (default: code rules, then Claude at effort low), "rules" (no model) or "off" (the red team's
// filter-off column). The offline rehearsal uses the rules only. Claude's client is made on first use, so the bank starts without credentials.
const filterSetting = process.env.QEDI_SHOP_FILTER ?? "on";
if (!["on", "rules", "off"].includes(filterSetting)) throw new Error(`QEDI_SHOP_FILTER must be on, rules or off, not "${filterSetting}"`);
let filterModel: FilterModel | undefined;
const shopFilter = filterSetting === "off" || filterSetting === "rules" ? filterSetting
  : process.env.AGENT_MODE === "fixture" ? "rules"
  : (args => (filterModel ??= claudeFilterModel())(args)) satisfies FilterModel;

// The dispute agent (Claude at effort high) writes the reasoning; recommend() still picks the outcome. Its client is made on
// the first complaint. The offline rehearsal keeps the table's reasoning.
let disputeModel: DisputeModel | undefined;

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
  shopFilter,
  explainDispute: process.env.AGENT_MODE === "fixture" ? undefined
    : (c, reads) => explainDispute(c, reads, disputeModel ??= claudeDisputeModel()),
});
if (chain) setInterval(() => bank.sealNow().catch(err => console.error(`Seal failed, retrying with the next batch: ${(err as Error).message}`)), SEAL_EVERY_MS);
await app.listen({ host: "127.0.0.1", port: PORTS.bank });
