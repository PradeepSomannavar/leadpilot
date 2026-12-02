import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SAIDA = path.join(process.cwd(), "evidence", "ia-360-w4");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}
const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;

function sql(query: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_deskcomm-crm", "psql", "-U", "postgres", "-d", "postgres", "-t", "-c", query],
    { encoding: "utf8" },
  );
}

async function login(page: Page): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.getByLabel(/e-?mail/i).fill(creds.users.manager!.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test.describe("QA — the authorship seal with the already lived funnel", () => {
  test("how many seals the owner sees after a few weeks of use", async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(SAIDA, { recursive: true });

    sql(`
      update crm_stages s set last_change_actor_kind='user',
             last_change_at = now() - (random()*30 || ' days')::interval
        from crm_pipelines p, organizations o
       where s.pipeline_id=p.id and p.organization_id=o.id and o.slug='e2e-test-org'
         and s.is_archived=false;
    `);
    sql(`
      update crm_stages s set last_change_actor_kind='ai', last_change_at = now()
        from crm_pipelines p, organizations o
       where s.pipeline_id=p.id and p.organization_id=o.id and o.slug='e2e-test-org'
         and s.is_archived=false
         and s.id = (select s2.id from crm_stages s2 join crm_pipelines p2 on p2.id=s2.pipeline_id
                      join organizations o2 on o2.id=p2.organization_id
                     where o2.slug='e2e-test-org' and s2.is_archived=false
                     order by s2.position desc limit 1);
    `);

    await login(page);
    await page.goto(`${APP_URL}/app/settings/tenant/pipelines`);
    await page.waitForLoadState("networkidle");

    const ofAgent = page.locator('[data-autoria="ai"]');
    const ofHuman = page.locator('[data-autoria="user"]');
    const nAgent = await ofAgent.count();
    const nHuman = await ofHuman.count();

    console.info(`[QA] selos na tela → assistente: ${nAgent} · você/time: ${nHuman}`);
    console.info(
      `[QA] proporção do sinal que importa: ${nAgent}/${nAgent + nHuman} = ` +
        `${Math.round((nAgent / Math.max(1, nAgent + nHuman)) * 100)}%`,
    );

    const alturas = await page.evaluate(() => {
      const selos = [...document.querySelectorAll("[data-autoria]")];
      const rows = [...document.querySelectorAll('[data-testid^="etapa-"]')];
      const sum = (els: Element[]) =>
        els.reduce((t, e) => t + (e as HTMLElement).getBoundingClientRect().height, 0);
      return { selos: sum(selos), linhas: sum(rows) };
    });
    const pct = Math.round((alturas.selos / Math.max(1, alturas.linhas)) * 100);
    console.info(
      `[QA] altura ocupada por selo: ${Math.round(alturas.selos)}px de ${Math.round(alturas.linhas)}px da lista (${pct}%)`,
    );

    await page.screenshot({
      path: path.join(SAIDA, "qa-selo-no-funil-usado.png"),
      fullPage: true,
    });
    console.info("[QA] captura salva: qa-selo-no-funil-usado.png");

    expect(nAgent, "o estado simulado precisa produzir o selo do assistente").toBeGreaterThan(0);
    expect(nHuman, "mudança feita por pessoa não deve gerar selo").toBe(0);
  });
});
