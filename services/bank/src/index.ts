import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PORTS, loadKeys } from "@qedi/shared/node";
import { buildApp } from "./app";
import { openDb } from "./db";
import { configuredRail } from "./rails/config";
import { mcpShopClient } from "./shops";

const dataDir = fileURLToPath(new URL("../../../data/", import.meta.url));
mkdirSync(dataDir, { recursive: true });

const { app } = buildApp({
  db: openDb(dataDir + "qedi.db"),
  rail: configuredRail(),
  shops: mcpShopClient,
  bankPrivateKey: loadKeys("bank").privateKey,
  shopPublicKey: shop_id => loadKeys(shop_id).publicKey,
});
await app.listen({ host: "127.0.0.1", port: PORTS.bank });
