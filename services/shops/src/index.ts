// MOCK: fictional shops. Real: merchant MCP servers.
import { PORTS, SHOP_IDS, loadKeys } from "@qedi/shared/node";
import { shopConfig } from "./catalog";
import { Shop } from "./shop";
import { buildShopApp } from "./server";

for (const shopId of SHOP_IDS) {
  const shop = new Shop(() => shopConfig(shopId), loadKeys(shopId).privateKey);
  await buildShopApp(shop).listen({ host: "127.0.0.1", port: PORTS[shopId] });
  console.log(`${shopId} ${shop.name} on :${PORTS[shopId]} (MCP at /mcp)`);
}
