import { defineConfig } from "vitest/config";
import path from "node:path";



export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/mysql/**/*.test.ts"],
    globals: false,


    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,


    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key-not-a-placeholder-1234567890-1234567890",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "server-only": path.resolve(__dirname, "node_modules/next/dist/compiled/server-only/empty.js"),
    },
  },
});
