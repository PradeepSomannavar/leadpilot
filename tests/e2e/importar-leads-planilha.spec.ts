import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/importar-leads");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
  kanban?: { pipeline_id: string; stage_id: string };
}

function loadCreds(): Creds {
  const needsBase = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.agent;
  };
  if (needsBase()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.kanban?.pipeline_id || !c.kanban?.stage_id) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-kanban.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  return c;
}

const creds = loadCreds();
const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SUFFIX = `${Date.now()}`.slice(-7);
const NAME_OF_DEAL = `Importado E2E ${SUFFIX}`;

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

test("import a spreadsheet without choosing a stage (there is no such selector) and the business is born in the first stage of the funnel", async ({
  page,
}) => {
  await login(page, creds.users.agent!.email);
  await page.goto("/app/kanban");

  await page.getByTestId("abrir-importar-leads").click();

  const dialog = page.getByRole("dialog", { name: "Import leads from a spreadsheet" });
  await expect(dialog).toBeVisible();

  await expect(dialog.getByLabel("Destination pipeline")).toBeVisible();
  await expect(dialog.getByText(/há escolha de etapa|escolha de etapa/i)).toHaveCount(0);

  const csv = `nome\n${NAME_OF_DEAL}\n`;
  await dialog.getByTestId("arquivo-de-leads").setInputFiles({
    name: "leads.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv, "utf8"),
  });

  await expect(dialog.getByRole("alert")).toHaveCount(0);
  const summary = dialog.getByTestId("resumo-da-importacao");
  await expect(summary).toBeVisible({ timeout: 15_000 });
  await expect(summary).toContainText("1");
  await expect(summary).toContainText("leads created");
  await capture(page, "resumo-da-importacao");

  const { data: deal, error } = await admin
    .from("crm_leads")
    .select("id, pipeline_id, stage_id")
    .eq("organization_id", creds.org_id)
    .eq("title", NAME_OF_DEAL)
    .single();
  expect(error).toBeNull();
  expect(deal?.pipeline_id).toBe(creds.kanban!.pipeline_id);
  expect(deal?.stage_id).toBe(creds.kanban!.stage_id);

  await page.goto(`/app/pipelines/${creds.kanban!.pipeline_id}`);
  await expect(page.getByText(NAME_OF_DEAL)).toBeVisible({ timeout: 15_000 });
});


test("Invalid CNPJ entered fails via API before creating company, person or contact", async ({ page }) => {
  await login(page, creds.users.manager!.email);
  const flag = "MODULO_CRM_B2B";
  const previous = await admin.from("platform_config").select("valor").eq("chave", flag).maybeSingle();
  expect(previous.error).toBeNull();
  expect((await admin.from("platform_config").upsert({ chave: flag, valor: "ligado" }, { onConflict: "chave" })).error).toBeNull();
  const name = `CNPJ inválido lote ${SUFFIX}`;
  const person = `Pessoa recusada ${SUFFIX}`;
  let batchId: string | undefined;
  try {
    const response = await page.request.post("/api/v1/imports", { multipart: {
      file: { name: "cnpj-invalido.csv", mimeType: "text/csv", buffer: Buffer.from(
        `Empresa,CNPJ,Pessoa,Telefone\n${name},11.222.333/0001-00,${person},+5511999017101\n${name},22.222.222/0001-00,${person},+5511999017102\n`,
      ) },
      mapping: JSON.stringify({ company_name: "Business", cnpj: "CNPJ", person_name: "Person", phone: "Phone" }),
      enrich: "false",
    } });
    expect(response.status()).toBe(201);
    const { data: date } = (await response.json()) as { data: { batch_id: string; failed_rows: number; successful_rows: number } };
    batchId = date.batch_id;
    expect(date.failed_rows).toBe(2);
    expect(date.successful_rows).toBe(0);
    for (const [table, column, value] of [["companies", "trade_name", name], ["people", "full_name", person], ["contacts", "name", person]]) {
      const read = await admin.from(table!).select("id", { count: "exact", head: true }).eq("organization_id", creds.org_id).eq(column!, value!);
      expect(read.error).toBeNull();
      expect(read.count).toBe(0);
    }
    const rows = await admin.from("import_rows").select("status,error").eq("organization_id", creds.org_id).eq("batch_id", batchId);
    expect(rows.error).toBeNull();
    expect(rows.data).toHaveLength(2);
    expect(rows.data?.every((r) => r.status === "failed" && r.error ===
          "CNPJ inválido: confira as 12 posições (dígitos ou letras) e os 2 dígitos verificadores.")).toBe(true);
  } finally {
    if (batchId) expect((await admin.from("import_batches").delete().eq("id", batchId).eq("organization_id", creds.org_id)).error).toBeNull();
    const restaurado = previous.data
      ? await admin.from("platform_config").update({ valor: previous.data.valor }).eq("chave", flag)
      : await admin.from("platform_config").delete().eq("chave", flag);
    expect(restaurado.error).toBeNull();
  }
});
