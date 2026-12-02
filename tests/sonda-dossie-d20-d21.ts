import { chromium, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";

import { BASE, CARD_ATTR, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const DB = carregarEnvLocal().SUPABASE_DB_URL!;

const sql = (q: string): string =>
  execFileSync("psql", [DB, "-tA", "-c", q], { encoding: "utf8" }).trim();


async function rowsOfTimeline(page: Page): Promise<string[]> {
  const sheet = page.locator('[role="dialog"]');
  return (await sheet.locator("li").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());
}

async function main(): Promise<void> {

  const lead = sql(
    `select l.id from crm_leads l
      where (select count(*) from crm_lead_activities a where a.lead_id = l.id) between 1 and 8
      order by l.id limit 1`,
  );
  const pipe = sql(`select pipeline_id from crm_leads where id = '${lead}'`);
  const original = sql(`select coalesce(description, '') from crm_leads where id = '${lead}'`);
  const brand = `sonda D20 ${sql("select to_char(now(), 'HH24:MI:SS')")}`;
  console.info(`alvo: ${lead.slice(0, 8)} · descrição original: ${JSON.stringify(original)}`);

  const restore = (): void => {
    const v = original === "" ? "null" : `'${original.replace(/'/g, "''")}'`;
    sql(`update crm_leads set description = ${v} where id = '${lead}'`);
    console.info("· lead restaurado");
  };
  process.on("exit", restore);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const page = await ctx.newPage();
  await login(page, "manager");
  await page.goto(`${BASE}/app/pipelines/${pipe}`, { waitUntil: "networkidle" });
  await page.locator(`[${CARD_ATTR}="${lead}"]`).click();
  const sheet = page.locator('[role="dialog"]');
  await sheet.waitFor({ timeout: 15_000 });
  await page.waitForTimeout(2_000);

  const before = await rowsOfTimeline(page);
  const channel = await sheet.getAttribute("data-realtime-status");
  console.info(`ANTES: ${before.length} linhas · canal do dossiê: ${channel}`);


  await sheet.locator("#description").fill(brand);
  await sheet.getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(3_000);

  const open = await sheet.isVisible();
  const after = await rowsOfTimeline(page);
  const newValue = after.filter((l) => !before.includes(l));
  const edit = after.find((l) => l.includes("Deal data changed"));
  console.info(`D20.1 Sheet continua aberto ........ ${open}`);
  console.info(`D20.2 linhas: ${before.length} → ${after.length} (${newValue.length} nova(s))`);
  console.info(`D20.3 linha da edição .............. ${edit ? JSON.stringify(edit) : "AUSENTE"}`);
  console.info(`D20.4 marcada como "agora" ......... ${edit?.includes("agora") ?? false}`);


  console.info(`D20.5 valor NÃO vazou p/ a linha ... ${!after.some((l) => l.includes(brand))}`);


  const onlyDescription =
    !!edit?.includes("a descrição") &&
    !["o título", "o valor", "a data prevista", "as tags"].some((n) => edit.includes(n));
  console.info(`D20.6 nomeia SÓ o campo alterado ... ${onlyDescription}`);
  await page.screenshot({ path: "evidence/wave6-d20-editar-sem-fechar.png" });

  const beforeEmpty = await rowsOfTimeline(page);
  const stampBefore = sql(`select updated_at from crm_leads where id = '${lead}'`);
  let patchesSent = 0;
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes(`/api/v1/leads/${lead}`)) patchesSent += 1;
  });
  await sheet.getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(3_000);
  const afterEmpty = await rowsOfTimeline(page);
  const stampAfter = sql(`select updated_at from crm_leads where id = '${lead}'`);
  console.info(`D20.7a a requisição SAIU ........... ${patchesSent} PATCH`);
  console.info(`D20.7b o banco foi tocado .......... ${stampBefore !== stampAfter} (updated_at mudou)`);
  console.info(
    `D20.7c e mesmo assim NÃO registrou ... ${afterEmpty.length === beforeEmpty.length} (${beforeEmpty.length} → ${afterEmpty.length})`,
  );


  const beforeD21 = await rowsOfTimeline(page);
  const otherTab = await ctx.newPage();
  await otherTab.goto(`${BASE}/app/pipelines/${pipe}`, { waitUntil: "networkidle" });
  const http = await otherTab.evaluate(
    async ([id, text]) => {
      const r = await fetch(`/api/v1/leads/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ description: text }),
      });
      return r.status;
    },
    [lead, `${brand} — da outra aba`],
  );
  await page.waitForTimeout(4_000);
  const afterD21 = await rowsOfTimeline(page);
  const arrived = afterD21.length > beforeD21.length;
  const toAlive = afterD21.filter((l) => l.includes("agora")).length;
  console.info(`D21.1 PATCH da outra aba ........... http ${http}`);
  console.info(`D21.2 entrou sem recarregar ........ ${arrived} (${beforeD21.length} → ${afterD21.length})`);
  console.info(`D21.3 linhas marcadas "agora" ...... ${toAlive}`);
  console.info(`D21.4 canal ........................ ${await sheet.getAttribute("data-realtime-status")}`);
  await page.screenshot({ path: "evidence/wave6-d21-outra-aba-ao-vivo.png" });

  await browser.close();
}

void main();
