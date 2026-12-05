import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { PORTS, URLS } from "@qedi/shared";

export default defineConfig({
  plugins: [react()],
  server: {
    port: PORTS.web,
    strictPort: true,
    proxy: {
      "/api": URLS.bank,
      "/agent": { target: URLS.agent, rewrite: path => path.replace(/^\/agent/, "") },
    },
  },
});
