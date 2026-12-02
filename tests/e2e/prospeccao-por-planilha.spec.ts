import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal, destinoEhLocal } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const env = carregarEnvLocal();
const URL_SUPABASE = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const admin = createClient(URL_SUPABASE, env.SUPABASE_SERVICE_ROLE_KEY ?? "", {
  auth: { autoRefreshToken: false, persistSession: false },
});

const EVIDENCE = path.join(process.cwd(), "evidence", "prospeccao-por-planilha");
const NAME_CAMPAIGN = "E2E Lista da feira QA";

const CSV = [
  "empresa;telefone;site;segmento",
  "Padaria Alfa QA;(11) 98765-0001;;padaria",
  "Padaria Beta QA;(11) 98765-0002;;padaria",
  "Padaria Gama QA;(11) 98765-0003;;padaria",
  "Padaria Sem Fone QA;;;padaria",
  "Padaria Repetida QA;(11) 98765-0001;;padaria",
].join("\r\n");

async function cleanCampaign(orgId: string): Promise<void> {
  const { data: campaigns } = await admin
    .from("prospecting_campaigns")
    .select("id")
    .eq("organization_id", orgId)
    .eq("name", NAME_CAMPAIGN);
  for (const c of campaigns ?? []) {
    const id = (c as { id: string }).id;
    await admin.from("prospecting_candidates").delete().eq("organization_id", orgId).eq("campaign_id", id);
    await admin.from("prospecting_campaigns").delete().eq("organization_id", orgId).eq("id", id);
  }
}

function orgOfTeste(): string {
  const creds = JSON.parse(fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8")) as {
    org_id: string;
  };
  return creds.org_id;
}

test.describe("Prospecting from the spreadsheet itself (spec 30)", () => {
  test.beforeAll(async () => {
    if (!destinoEhLocal(URL_SUPABASE)) {
      throw new Error(`RECUSADO: ${URL_SUPABASE} não é loopback — esta spec não escreve fora do local.`);
    }
    await cleanCampaign(orgOfTeste());
  });

  test.afterAll(async () => {
    await cleanCampaign(orgOfTeste());
  });

  test("without search key: 5 lines become 3 companies, 2 rejected with the line, 'Spreadsheet' campaign", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await loginComoAdmin(page, lerCreds());
    await page.goto("/app/prospecting");

    await page.getByRole("tab", { name: "Use my spreadsheet" }).click();
    await expect(page.getByRole("tab", { name: "Use my spreadsheet" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await page
      .locator("#prospecting-arquivo")
      .setInputFiles({ name: "lista-qa.csv", mimeType: "text/csv", buffer: Buffer.from(CSV, "utf8") });
    await page.locator("#prospecting-lista-nome").fill(NAME_CAMPAIGN);
    await page.locator("#prospecting-lista-nicho").fill("padarias");
    await page.locator("#prospecting-lista-origem").fill("clientes da feira QA");

    await page.getByRole("button", { name: "Review the list before importing" }).click();
    await expect(page.getByText("3 entram · 2 ficam de fora", { exact: true })).toBeVisible();
    await expect(page.getByText("Linha 5: Sem telefone.", { exact: true })).toBeVisible();
    await expect(page.getByText("Nada foi importado ainda", { exact: false })).toBeVisible();
    const { count: campaignsInPreview } = await admin
      .from("prospecting_campaigns")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgOfTeste())
      .eq("name", NAME_CAMPAIGN);
    expect(campaignsInPreview).toBe(0);

    const importValue = page.getByRole("button", { name: "Import spreadsheet" });
    await expect(importValue).toBeEnabled();
    await importValue.click();

    await expect(page.getByText("5 linhas · 3 entraram", { exact: false })).toBeVisible();
    await expect(page.getByText("2 ficam de fora", { exact: false })).toBeVisible();

    await expect(page.getByText("Linha 5: Sem telefone.", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Linha 6: Telefone repetido na planilha. (linha 2)", { exact: true }),
    ).toBeVisible();

    await expect(
      page.getByRole("heading", { level: 2, name: NAME_CAMPAIGN, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: new RegExp(`${NAME_CAMPAIGN}.*Planilha · .*3 empresas`) }),
    ).toBeVisible();
    await expect(page.getByRole("row", { name: /Padaria (Alfa|Beta|Gama) QA/ })).toHaveCount(3);
    await expect(page.getByRole("row", { name: /Padaria (Sem Fone|Repetida) QA/ })).toHaveCount(0);

    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE, "importacao-da-planilha.png"), fullPage: true });
  });
});
