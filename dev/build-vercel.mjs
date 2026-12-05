// Vercel build (runs on Vercel via `npm run build:vercel`, or locally): writes .vercel/output in the Build Output API v3 format.
//   static/   → public/ (storefront and demo panel)
//   functions/shop.func → one bundled Node function serving /mcp, /api/*, /admin/*, /health
// (not named "api": Vercel reserves /api and would answer /api/* with 404 before our route)
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const out = ".vercel/output";
// Every function instance must sign with the same key, or the bank's signature check fails after a cold start.
// The key comes from SHOP_PRIVATE_KEY_PEM (project env) or from shop-key.pem uploaded with `vercel deploy`.
const pem = process.env.SHOP_PRIVATE_KEY_PEM ?? (existsSync("shop-key.pem") ? readFileSync("shop-key.pem", "utf8") : undefined);
if (!pem) console.warn("⚠️  no SHOP_PRIVATE_KEY_PEM / shop-key.pem: each instance will use its own temporary key");
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/functions/shop.func`, { recursive: true });
await build({
  entryPoints: ["src/vercel-handler.ts"], outfile: `${out}/functions/shop.func/index.mjs`, bundle: true, platform: "node", target: "node22", format: "esm",
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  minify: true, legalComments: "none", logLevel: "warning",
  define: pem ? { "process.env.SHOP_PRIVATE_KEY_PEM": JSON.stringify(pem) } : {},
});
writeFileSync(`${out}/functions/shop.func/.vc-config.json`, JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 30 }, null, 2));
cpSync("public", `${out}/static`, { recursive: true });
writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: "^/$", dest: "/index.html" },
    { handle: "filesystem" },
    { src: "^/(mcp|health|api/.*|admin/.*)$", dest: "/shop" },
  ],
}, null, 2));
console.log(`built ${out}`);
