import { resolve } from "node:path";
import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig(({ mode }) => ({
  plugins: [preact()],
  resolve: {
    alias: {
      "@darpan-extensions": resolve(import.meta.dirname, "src/extensions/index.ts"),
      "@darpan-extensions-ui": resolve(import.meta.dirname, "src/extensions/ui.ts"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: mode === "development",
    target: "chrome125",
    modulePreload: false,
    rollupOptions: {
      input: {
        background: "src/background/index.ts",
        ui: "src/ui/index.html",
        popup: "src/ui/popup.html",
        sidepanel: "src/ui/sidepanel.html",
      },
      output: {
        entryFileNames: (c) =>
          c.name === "background" ? "background.js" : "assets/[name]-[hash].js",
      },
    },
  },
}));
