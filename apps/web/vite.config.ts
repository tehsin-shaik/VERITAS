import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const gateway = process.env.GATEWAY_URL ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: gateway, ws: true } },
  },
  preview: {
    port: 4173,
    proxy: { "/api": { target: gateway, ws: true } },
  },
});
