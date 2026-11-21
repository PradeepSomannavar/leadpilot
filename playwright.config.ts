import { readFileSync } from "node:fs";

import { defineConfig } from "@playwright/test";

/** Lê o `.env.e2e` — o ambiente LOCAL da suíte. */
function envDoE2E(): Record<string, string> {
  let bruto: string;
  try {
    bruto = readFileSync(".env.e2e", "utf8");
  } catch {
    throw new Error(
      "Falta o .env.e2e — rode `pnpm e2e:env` (precisa do Supabase local de pé).\n" +
        "Sem ele o app sob teste carregaria o .env.local, que aponta para PRODUÇÃO.",
    );
  }
  const env: Record<string, string> = {};
  for (const linha of bruto.split("\n")) {
    const limpa = linha.trim();
    if (limpa === "" || limpa.startsWith("#")) continue;
    const i = limpa.indexOf("=");
    if (i <= 0) continue;
    env[limpa.slice(0, i)] = limpa.slice(i + 1);
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  // Um `.env.e2e` apontando para fora do localhost é pior que nenhum, porque
  // parece seguro.
  if (!url.startsWith("http://127.0.0.1") && !url.startsWith("http://localhost")) {
    throw new Error(`.env.e2e aponta para um Supabase que não é local (${url}) — recusado.`);
  }
  return env;
}

/** Publica o `.env.e2e` no ambiente do PROCESSO DE TESTE, não só do servidor. */
function publicarNoProcesso(env: Record<string, string>): Record<string, string> {
  for (const [chave, valor] of Object.entries(env)) {
    if (process.env[chave] === undefined) process.env[chave] = valor;
  }
  return env;
}

/**
 * O `.env.e2e` é publicado ANTES de a porta ser decidida — e a ordem é o
 * conserto, não estilo.
 */
const ENV_DO_E2E = publicarNoProcesso(envDoE2E());

// Porta do dev server sob teste. Default 3001; sobrescreva com E2E_PORT (no
// shell ou no próprio `.env.e2e`) quando a 3001 já estiver ocupada por outro …
const PORT = process.env.E2E_PORT ?? "3001";
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  timeout: 30_000,
  fullyParallel: false,
  /**
   * UM worker. `fullyParallel: false` serializa apenas DENTRO de cada arquivo —
   * entre arquivos o Playwright continua abrindo vários workers, e estes specs …
   */
  workers: 1,
  retries: 0,
  use: {
    baseURL: BASE_URL,
    // ⚠️ Era `on-first-retry`, e com `retries: 0` logo acima isso significa
    // **trace nunca gravado**.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Menus, seletores e diálogos têm animação de entrada e saída (`ds-painel`,
    // `ds-modal` em globals.css).
    contextOptions: { reducedMotion: "reduce" },
    // O app registra um service worker em todo /app (ADR-0006), e uma navegação
    // respondida por ele não passa por `page.route`/`context.route` — specs que …
    serviceWorkers: "block",
  },
  webServer: {
    // Produção (`next build` antes!): dev-server compila por rota (40-80s) e
    // Turbopack dev quebra cookies() fora do request scope — inviável p/ e2e. …
    command: `pnpm exec next start --port ${PORT} --keepAliveTimeout 125000`,
    // O ambiente do servidor sob teste vem do `.env.e2e`, INJETADO aqui — e não
    // do `.env.local`, que num checkout de trabalho aponta para PRODUÇÃO. …
    env: ENV_DO_E2E,
    url: BASE_URL,
    // false: reusar um server que já ocupa a porta pode ser OUTRO processo
    // (ex.: bundle do Remotion na 3000) — o teste precisa do NOSSO next start.
    reuseExistingServer: false,
    // Sobre a precedência de `env`, MEDIDO (Playwright 1.5x, 2026-08-07) com um
    // webServer que imprime o que recebeu:
    timeout: 120_000,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
