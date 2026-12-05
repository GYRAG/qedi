import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { PORTS, URLS } from "@qedi/shared";

export default defineConfig({
  plugins: [react()],
  // Read VITE_* variables from the repository root .env, next to the other services' settings.
  envDir: "../..",
  server: {
    port: PORTS.web,
    strictPort: true,
    // One origin (http://localhost:5173) for the browser, so passkeys work and no service needs CORS.
    proxy: {
      "/api": URLS.bank,
      "/agent": { target: URLS.agent, rewrite: path => path.replace(/^\/agent/, "") },
    },
  },
});
