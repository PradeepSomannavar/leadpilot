import * as fs from "node:fs";

import { chromium } from "@playwright/test";
import { Pool } from "pg";

import { BASE, CARD_ATTR, carimbar, login } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const suffix = carimbar([
  "tests/sonda-score-no-card.ts",
  "components/kanban/ScoreSlot.tsx",
  "lib/kanban/card-state.ts",
  "lib/leads/score-writer.ts",
  "app/api/v1/pipelines/[id]/board/route.ts",
]);

const DB = carregarEnvLocal().SUPABASE_DB_URL!;

const RESIDUO = "evidence/.sonda-score-residuo.json";

interface Residuo {
  org: string;
  contact: string;
  texto: string;
}

async function reponResiduo(pool: Pool): Promise<void> {
  if (!fs.existsSync(RESIDUO)) return;
  const r = JSON.parse(fs.readFileSync(RESIDUO, "utf8")) as Residuo;
  await pool.query(
    `update lead_state set next_action = $3, next_action_seq = next_action_seq + 1
      where organization_id = $1 and contact_id = $2 and next_action is null`,
    [r.org, r.contact, r.texto],
  );
  fs.unlinkSync(RESIDUO);
  console.info("(repus a proposta que uma execução anterior deixou pendente)");
}

async function main(): Promise<void> {
  const creds = JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8")) as {
    crm_vivo: { pipeline_id: string };
  };
  const pipelineId = creds.crm_vivo.pipeline_id;
  const pool = new Pool({ connectionString: DB });
  await reponResiduo(pool);



  const { rows: withScore } = await pool.query<{ id: string; title: string; prob: string; band: string }>(
    `select l.id, l.title, sc.ai_probability::text as prob, sc.ai_probability_band as band
       from crm_leads l
       join crm_lead_scores sc on sc.lead_id = l.id
       left join lead_state ls
              on ls.contact_id = l.contact_id and ls.organization_id = l.organization_id
      where l.pipeline_id = $1 and l.status = 'open'
        and sc.ai_probability is not null
        and (ls.next_action is null or btrim(ls.next_action) = '')
      order by l.title
      limit 1`,
    [pipelineId],
  );
  let target = withScore[0];
  let proposalReleased: { contact: string; org: string; texto: string } | null = null;

  if (!target) {
    const { rows } = await pool.query<{
      id: string; title: string; prob: string; band: string; contact_id: string;
      organization_id: string; next_action: string;
    }>(
      `select l.id, l.title, sc.ai_probability::text as prob, sc.ai_probability_band as band,
              l.contact_id, l.organization_id, ls.next_action
         from crm_leads l
         join crm_lead_scores sc on sc.lead_id = l.id
         join lead_state ls
           on ls.contact_id = l.contact_id and ls.organization_id = l.organization_id
        where l.pipeline_id = $1 and l.status = 'open' and sc.ai_probability is not null
        order by l.title
        limit 1`,
      [pipelineId],
    );
    const candidate = rows[0];
    if (!candidate) throw new Error("nenhum lead com score no board — nada a provar");
    console.info(
      `PRECEDÊNCIA: "${candidate.title}" tem proposta pendente, então o medidor está escondido ` +
        `pelo slot único. Encenando a decisão humana para liberá-lo.`,
    );
    fs.writeFileSync(
      RESIDUO,
      JSON.stringify({
        org: candidate.organization_id,
        contact: candidate.contact_id,
        texto: candidate.next_action,
      }),
    );
    await pool.query(
      `update lead_state set next_action = null, next_action_seq = next_action_seq + 1
        where organization_id = $1 and contact_id = $2`,
      [candidate.organization_id, candidate.contact_id],
    );
    proposalReleased = {
      contact: candidate.contact_id,
      org: candidate.organization_id,
      texto: candidate.next_action,
    };
    target = { id: candidate.id, title: candidate.title, prob: candidate.prob, band: candidate.band };
  }

  const { rows: withoutScore } = await pool.query<{ id: string; title: string }>(
    `select l.id, l.title
       from crm_leads l
       left join crm_lead_scores sc on sc.lead_id = l.id
      where l.pipeline_id = $1 and l.status = 'open'
        and (sc.lead_id is null or sc.ai_probability is null)
      order by l.title
      limit 1`,
    [pipelineId],
  );
  const control = withoutScore[0];
  if (!control) throw new Error("nenhum lead SEM score — o par do cenário 17 não existe");

  console.info(`alvo COM score:  "${target.title}" → ${target.prob}% ${target.band}`);
  console.info(`controle SEM:    "${control.title}"`);

  const browser = await chromium.launch();
  const page = await browser
    .newContext({ viewport: { width: 1900, height: 950 } })
    .then((c) => c.newPage());
  try {
    await login(page, "manager");
    await page.goto(`${BASE}/app/pipelines/${pipelineId}`, { waitUntil: "networkidle" });

    const card = page.locator(`[${CARD_ATTR}="${target.id}"]`);
    await card.waitFor({ state: "visible", timeout: 20_000 });
    await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(1_000);


    const hasProposal = await card.getByRole("button", { name: /^Aprovar:/ }).count();
    console.info(`0. pré-condição — o alvo NÃO tem proposta pendente: ${hasProposal === 0}`);

    const medidor = card.getByRole("button", { name: /^Probabilidade/ });
    const showsMedidor = await medidor.isVisible().catch(() => false);
    const text = (await card.textContent()) ?? "";
    const showsNumber = text.includes(`${Math.round(Number(target.prob))}%`);
    console.info(`1. o card mostra o medidor: ${showsMedidor}`);
    console.info(`2. e o número: ${showsNumber}`);

    await page.screenshot({ path: `evidence/wave5-15-card-com-score${suffix}.png` });


    await medidor.click();
    await page.waitForTimeout(600);
    const panel = page.getByTestId("score-evidencias");
    const opened = await panel.isVisible().catch(() => false);
    const content = opened ? ((await panel.textContent()) ?? "") : "";
    const hasEvidencias = /[+−]\d+/.test(content);
    console.info(`3. o porquê abre ao clique: ${opened}`);
    console.info(`4. e traz as evidências com peso: ${hasEvidencias}`);
    if (opened) console.info(`   painel: ${content.slice(0, 120).replace(/\s+/g, " ")}`);
    await page.screenshot({ path: `evidence/wave5-15-evidencias-abertas${suffix}.png` });
    await page.keyboard.press("Escape");


    const cardCtrl = page.locator(`[${CARD_ATTR}="${control.id}"]`);
    await cardCtrl.waitFor({ state: "visible", timeout: 10_000 });
    const ctrlMedidor = await cardCtrl.getByRole("button", { name: /^Probabilidade/ }).count();
    const ctrlText = (await cardCtrl.textContent()) ?? "";
    const withoutScoreInvented = ctrlMedidor === 0 && !/\d+%/.test(ctrlText);
    console.info(`5. o lead sem sinal NÃO mostra score inventado: ${withoutScoreInvented}`);

    const passou =
      hasProposal === 0 && showsMedidor && showsNumber && opened && hasEvidencias && withoutScoreInvented;
    console.info(
      passou
        ? "PASS   cenário 15 (medidor + porquê) e 17 (vazio honesto), na mesma tela"
        : "FALHA  ver as linhas acima",
    );
    if (!passou) process.exitCode = 1;
  } finally {
    await browser.close();
    if (proposalReleased) {

      await pool.query(
        `update lead_state set next_action = $3, next_action_seq = next_action_seq + 1
          where organization_id = $1 and contact_id = $2`,
        [proposalReleased.org, proposalReleased.contact, proposalReleased.texto],
      );
      if (fs.existsSync(RESIDUO)) fs.unlinkSync(RESIDUO);
    }
    await pool.end();
  }
}

void main();
