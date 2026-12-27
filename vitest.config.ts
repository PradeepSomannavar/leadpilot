import { defineConfig } from "vitest/config";
import path from "node:path";

import { selectGuards } from "./vitest.fences";



const CERCAS = selectGuards(__dirname);

export default defineConfig({


  test: {
    environment: "jsdom",


    testTimeout: 15_000,
    setupFiles: ["./tests/setup/vitest.setup.ts"],
    globals: true,
    coverage: { provider: "v8", reporter: ["text", "html"] },


    exclude: [
      "**/node_modules/**",
      ".next",
      "dist",
      ".claude/**",
      "tests/e2e/**",
      "tests/invariants/**",
      "tests/mysql/**",
      "tests/journeys/**",
      // These migration-tool suites use node:test and run with node --test.
      "tools/english-migration/*.test.mjs",


      "experiments/extensions/**",
    ],


    projects: [
      {
        extends: true,
        test: { name: "cercas", environment: "node", include: CERCAS },
      },
      {
        extends: true,
        test: { name: "produto", exclude: CERCAS },
      },
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),


      "server-only": path.resolve(__dirname, "node_modules/next/dist/compiled/server-only/empty.js"),
    },
  },
});
