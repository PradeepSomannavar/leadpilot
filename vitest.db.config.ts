import { defineConfig } from "vitest/config";
import path from "node:path";

// Config dedicada da suíte de invariantes de banco (tests/invariants/**).
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/invariants/**/*.test.ts"],
    globals: false,
    // Seed + queries via docker exec são lentos o suficiente pro default de 5s.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Todos os arquivos batem no MESMO container Postgres efêmero, com estado
    // GLOBAL compartilhado entre arquivos:
    fileParallelism: false,
    // Banco NOVO por arquivo, copiado do molde que scripts/test-db.sh preparou.
    // É o que tira a ordem de execução de dentro do veredito (issue #207):
    setupFiles: ["./tests/db/banco-limpo-por-arquivo.ts"],
    // webhooks-trigger-events.test.ts chama os handlers REST diretamente (não
    // só SQL cru), e eles importam lib/env transitivamente (via lib/audit) …
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
      SUPABASE_SERVICE_ROLE_KEY:
        "test-service-role-key-not-a-placeholder-1234567890-1234567890",
    },
  },
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
});
