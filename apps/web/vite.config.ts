import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Ports from AGENTS.md. /api → bank, /agent → shopping agent.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:4000",
      "/agent": { target: "http://127.0.0.1:4200", rewrite: (p) => p.replace(/^\/agent/, "") },
    },
  },
});
