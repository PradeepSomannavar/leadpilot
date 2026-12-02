import { randomUUID } from "node:crypto";

import { chromium } from "@playwright/test";
import pg from "pg";

import { BASE, CREDS, EVIDENCE, carimbar, login, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const SUFFIX = carimbar([
  "lib/ai/agent-inbox-copy.ts",
  "lib/agent-engine/db/repository.ts",
  "app/api/v1/pipelines/[id]/board/route.ts",
  "app/app/ai/inbox/_components/AgentInboxList.tsx",
]);

const env = carregarEnvLocal();

const ORG = CREDS.org_id as string;
const PIPELINE = (CREDS as { crm_vivo: { pipeline_id: string } }).crm_vivo.pipeline_id;

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL });
  const brand = randomUUID();
  let leadFantasma: string | null = null;


  let noticesRun: string[] = [];

  try {


    const { rows: alvos } = await pool.query(
      `select ls.contact_id,
              l.id            as lead_id,
              l.pipeline_id,
              l.stage_id,
              coalesce(l.last_activity_at, l.created_at) as atividade
         from lead_state ls
         join crm_leads l
           on l.contact_id = ls.contact_id and l.status = 'open'
        where ls.organization_id = $1
          and coalesce(ls.next_action, '') <> ''
          and (select count(*) from crm_leads x
                where x.organization_id = $1
                  and x.contact_id = ls.contact_id
                  and x.status = 'open') = 1
        -- ORDER BY explícito: LIMIT 1 sem ordem é alvo SORTEADO, e uma sonda que
        -- mede um alvo diferente a cada execução não produz veredito comparável
        -- — o verde de hoje não fala do vermelho de ontem.
        order by ls.contact_id
        limit 1`,
      [ORG],
    );
    const target = alvos[0];
    if (!target) throw new Error("sem contato com próxima ação e um único negócio aberto");



    const { rows: created } = await pool.query(
      `insert into crm_leads
         (organization_id, pipeline_id, stage_id, contact_id, title, status,
          position_in_stage, last_activity_at)
       values ($1, $2, $3, $4, $5, 'open', 999999, $6)
       returning id`,
      [ORG, target.pipeline_id, target.stage_id, target.contact_id, `[sonda ${brand}]`, target.atividade],
    );
    leadFantasma = created[0]!.id as string;
    console.info(`empate criado: negócio fantasma ${leadFantasma} ao lado de ${target.lead_id}`);

    const { rows: beforeRows } = await pool.query(
      `select id from agent_inbox_items
        where organization_id = $1 and kind = 'next_action_ambiguous' and ref_id = $2`,
      [ORG, target.contact_id],
    );
    const before = new Set(beforeRows.map((r) => r.id as string));
    console.info(`avisos deste tipo ANTES de abrir o board: ${before.size}`);

    const browser = await chromium.launch();
    const page = await browser
      .newContext({ viewport: { width: 1440, height: 900 } })
      .then((c) => c.newPage());
    await login(page, "admin");


    await page.goto(`${BASE}/app/pipelines/${PIPELINE}`, { waitUntil: "networkidle" });

    const { rows: afterRows } = await pool.query(
      `select id, title, status from agent_inbox_items
        where organization_id = $1 and kind = 'next_action_ambiguous' and ref_id = $2`,
      [ORG, target.contact_id],
    );


    const newValue = afterRows.filter((r) => !before.has(r.id as string));
    noticesRun = newValue.map((r) => r.id as string);
    console.info(`avisos NASCIDOS do board (delta): ${newValue.length}`);

    await page.goto(`${BASE}/app/ai/inbox`, { waitUntil: "networkidle" });

    const row = page
      .locator('[data-testid="inbox-item"]')
      .filter({ hasText: "A IA propôs uma próxima ação" });
    await row.first().waitFor({ state: "visible", timeout: 15_000 });
    const inScreen = await row.count();
    const text = await row.first().innerText();
    await shotPage(page, `wave-4-ambiguo-na-caixa${SUFFIX}.png`);
    await browser.close();

    const wasborn = before.size === 0 && newValue.length === 1 && inScreen === 1;
    const rotulado = /Próxima ação sem negócio definido/.test(text);
    const withoutGeneric = !/Aviso do assistente/.test(text);
    const askChoice = /Escolha a qual negócio ela pertence/.test(text);

    console.info(
      `item NASCEU do board nesta execução (0 antes → 1 depois) e aparece uma vez só: ` +
        `${wasborn ? "SIM" : "NÃO"}`,
    );
    console.info(`rótulo específico na linha: ${rotulado ? "SIM" : "NÃO"}`);
    console.info(`a linha NÃO cai no genérico: ${withoutGeneric ? "SIM" : "NÃO"}`);
    console.info(`corpo diz o que fazer: ${askChoice ? "SIM" : "NÃO"}`);
    console.info(`print: ${EVIDENCE}/wave-4-ambiguo-na-caixa${SUFFIX}.png`);

    if (!(wasborn && rotulado && withoutGeneric && askChoice)) process.exitCode = 1;
  } finally {
    if (leadFantasma) {
      await pool.query(`delete from crm_lead_activities where lead_id = $1`, [leadFantasma]);
      await pool.query(`delete from crm_leads where id = $1`, [leadFantasma]);
      const { rowCount } = noticesRun.length
        ? await pool.query(`delete from agent_inbox_items where id = any($1::uuid[])`, [
            noticesRun,
          ])
        : { rowCount: 0 };
      console.info(`limpeza: negócio fantasma removido, ${rowCount} aviso(s) desta execução`);
    }
    await pool.end();
  }
}

void main();
