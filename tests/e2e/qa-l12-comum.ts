import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "../../scripts/lib/env-de-teste";

export const EVIDENCE = path.join(process.cwd(), "evidence/triagem-16set-l12");
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

export interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = loadEnvLocal();
export const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

export async function insertQaRecord(
  table: string,
  values: Record<string, unknown>,
): Promise<string> {
  let last = "";
  for (let i = 1; i <= 6; i++) {
    const { data: date, error } = await admin.from(table).insert(values).select("id").single();
    if (!error) return (date as { id: string }).id;
    last = error.message;
    const transient =
      /schema cache|upstream server|connection|timeout|503|Retrying/i.test(error.message);
    if (!transient) throw new Error(`${table}: ${error.message}`);
    recordQaEvidence(`[ambiente] insert em ${table}: tentativa ${i} caiu (${error.message})`);
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error(`${table}: 6 tentativas e a infra não respondeu — ${last}`);
}

export function creds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

export async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/app/inbox").catch(() => {});
  if (/\/app(\/|$|\?)/.test(page.url())) return;

  let last = "";
  for (let i = 1; i <= 4; i++) {
    await page.goto("/login");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    try {
      await page.waitForURL(/\/app/, { timeout: 45_000 });
      if (i > 1) recordQaEvidence(`[ambiente] login de ${email} só entrou na tentativa ${i}`);
      return;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
      recordQaEvidence(`[ambiente] login de ${email}: tentativa ${i} falhou (${page.url()})`);
      if (page.url().includes("/login/mfa")) {
        throw new Error(`${email} pede segundo fator — use outro papel nesta medição`);
      }
      await page.waitForTimeout(5_000);
    }
  }
  throw new Error(`login de ${email} falhou em 4 tentativas: ${last}`);
}

export async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true, animations: "disabled" });
}

export async function openConversation(page: Page, conversationId: string): Promise<void> {
  await page.goto(`/app/inbox/${conversationId}`);
  await page.waitForURL(new RegExp(`/app/inbox\\?id=${conversationId}`), { timeout: 90_000 });
}

export async function openBoard(page: Page, pipelineId: string, titulo: string): Promise<void> {
  for (let i = 1; i <= 6; i++) {
    await page.goto(`/app/pipelines/${pipelineId}`);
    const card = page.getByRole("group", { name: `Negócio: ${titulo}` });
    const errorLocal = page.getByText(/Não consegui carregar este funil/);
    const vencedor = await Promise.race([
      card.waitFor({ state: "visible", timeout: 45_000 }).then(() => "card" as const),
      errorLocal.waitFor({ state: "visible", timeout: 45_000 }).then(() => "erro" as const),
    ]).catch(() => "nada" as const);
    if (vencedor === "card") return;
    recordQaEvidence(`[ambiente] tentativa ${i} de abrir o quadro ${pipelineId}: ${vencedor}`);
    await page.waitForTimeout(3_000);
  }
  throw new Error(`o quadro ${pipelineId} não abriu em 6 tentativas`);
}

export async function measureOverflow(
  page: Page,
  selector: string,
): Promise<{ scrollWidth: number; clientWidth: number; transborda: boolean }> {
  return page.locator(selector).first().evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    transborda: el.scrollWidth > el.clientWidth + 1,
  }));
}

export async function pageOverflow(page: Page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    transborda: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  }));
}

export async function darkTheme(page: Page): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark" });
}

export function recordQaEvidence(row: string): void {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.appendFileSync(path.join(EVIDENCE, "medicoes.txt"), `${row}\n`);
}

export { expect };
