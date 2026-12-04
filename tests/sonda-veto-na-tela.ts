import { randomUUID } from "node:crypto";

import { chromium } from "@playwright/test";
import pg from "pg";

import { emitVetoActivity } from "@/lib/leads/veto-activity";
import { BASE, CREDS, EVIDENCE, login, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();

const ORG = CREDS.org_id as string;

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL });
  const traceId = randomUUID();
  let issued = false;

  try {
    const { rows } = await pool.query(
      `select l.organization_id, l.contact_id, l.id as lead_id
         from crm_leads l
        where l.contact_id is not null and l.status = 'open'
          and l.organization_id = $1
        limit 1`,
      [ORG],
    );
    const target = rows[0];
    if (!target) throw new Error("sem lead aberto com contato na org de e2e");

    const { rows: agents } = await pool.query(
      `select id from ai_agents where organization_id = $1 limit 1`,
      [ORG],
    );

    const r = await emitVetoActivity({
      pool,
      organizationId: target.organization_id,
      contactId: target.contact_id,
      traceId,
      gate: "pacing",
      code: "rate_limited",
      agentId: agents[0]?.id ?? null,
    });
    issued = true;
    console.info(`emissor de produção devolveu: ${JSON.stringify(r)}`);

    const browser = await chromium.launch();
    const page = await browser
      .newContext({ viewport: { width: 1440, height: 900 } })
      .then((c) => c.newPage());
    await login(page, "admin");
    await page.goto(`${BASE}/app/contacts/${target.contact_id}`, { waitUntil: "networkidle" });
    await page.getByRole("tab", { name: "Timeline" }).click();



    const panel = page.locator("main");
    await panel
      .getByText(/Envio bloqueado|Nenhuma atividade registrada/)
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });

    const text = await panel.innerText();
    await shotPage(page, "wave-3-c11-veto-na-tela.png");
    await browser.close();

    const rotulado = /Envio bloqueado/.test(text);
    const withReason = /Não enviei/.test(text);
    const withoutUuid = !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(text);

    console.info(`rótulo em pt-BR ("Envio bloqueado"): ${rotulado ? "SIM" : "NÃO"}`);
    console.info(`motivo legível na linha: ${withReason ? "SIM" : "NÃO"}`);
    console.info(`sem UUID visível: ${withoutUuid ? "SIM" : "NÃO"}`);
    console.info(`print: ${EVIDENCE}/wave-3-c11-veto-na-tela.png`);

    if (!(rotulado && withReason && withoutUuid)) process.exitCode = 1;
  } finally {
    if (issued) {
      const { rowCount } = await pool.query(
        `delete from crm_lead_activities where type = 'send_vetoed' and source_id = $1`,
        [traceId],
      );
      console.info(`limpeza: ${rowCount} linha(s) desta execução removida(s) da timeline`);
    }
    await pool.end();
  }
}

void main();
