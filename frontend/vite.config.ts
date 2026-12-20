import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run build`          -> dist/ (served by the FastAPI backend)
// `npm run build:offline`  -> dist-offline/index.html (one self-contained file)
export default defineConfig(({ mode }) => ({
  plugins: mode === "offline" ? [react(), viteSingleFile()] : [react()],
  base: "./",
  define: { __OFFLINE__: JSON.stringify(mode === "offline") },
  server: {
    port: 5173,
    fs: { allow: [".."] },
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
  build: {
    outDir: mode === "offline" ? "dist-offline" : "dist",
    chunkSizeWarningLimit: 2000,
  },
}));
