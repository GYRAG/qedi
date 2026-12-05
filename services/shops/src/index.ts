// MOCK: fictional shops. Real: merchant MCP servers.
import Fastify from "fastify";
import { PORTS, SHOP_IDS } from "@qedi/shared";

for (const shopId of SHOP_IDS) {
  const app = Fastify();
  app.get("/health", async () => ({ ok: true, service: shopId }));
  await app.listen({ host: "127.0.0.1", port: PORTS[shopId] });
}
