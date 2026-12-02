import { readFileSync } from "node:fs";

import { defineConfig } from "@playwright/test";


function envAnd2And(): Record<string, string> {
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
  for (const row of bruto.split("\n")) {
    const cleans = row.trim();
    if (cleans === "" || cleans.startsWith("#")) continue;
    const i = cleans.indexOf("=");
    if (i <= 0) continue;
    env[cleans.slice(0, i)] = cleans.slice(i + 1);
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";


  if (!url.startsWith("http://127.0.0.1") && !url.startsWith("http://localhost")) {
    throw new Error(`.env.e2e aponta para um Supabase que não é local (${url}) — recusado.`);
  }
  return env;
}


function publishInProcess(env: Record<string, string>): Record<string, string> {
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return env;
}





const ENV_AND_2_AND = publishInProcess(envAnd2And());



const PORT = process.env.E2E_PORT ?? "3001";
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  timeout: 30_000,
  fullyParallel: false,




  workers: 1,
  retries: 0,
  use: {
    baseURL: BASE_URL,


    trace: "retain-on-failure",
    screenshot: "only-on-failure",


    contextOptions: { reducedMotion: "reduce" },


    serviceWorkers: "block",
  },
  webServer: {


    command: `pnpm exec next start --port ${PORT} --keepAliveTimeout 125000`,


    env: ENV_AND_2_AND,
    url: BASE_URL,


    reuseExistingServer: false,


    timeout: 120_000,
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
