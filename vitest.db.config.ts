import { defineConfig } from "vitest/config";
import path from "node:path";


export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/invariants/**/*.test.ts"],
    globals: false,

    testTimeout: 30_000,
    hookTimeout: 60_000,


    fileParallelism: false,


    setupFiles: ["./tests/db/banco-limpo-por-arquivo.ts"],


    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
      SUPABASE_SERVICE_ROLE_KEY:
        "test-service-role-key-not-a-placeholder-1234567890-1234567890",
    },
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
