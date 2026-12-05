// Local run: http://localhost:4101 (storefront), /panel.html (demo controls), /mcp (Shop MCP for the bank).
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { app } from "./app.js";

const port = Number(process.env.PORT ?? 4101);
app.use("/*", serveStatic({ root: "./public" }));
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "127.0.0.1" }, () => console.log(`ქედი ტექ (shop_a) on :${port} — storefront /, panel /panel.html, MCP /mcp`));
