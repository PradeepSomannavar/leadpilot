import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { recalculaScoreDoLead } from "../../lib/leads/score-writer";
import { GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";


const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const CONTACT_ONLY_BANT = "cccccccc-3333-4000-8000-0000000005a1";
const LEAD_ONLY_BANT = "cccccccc-6666-4000-8000-0000000005a1";
const CONTACT_WITH_LASTRO = "cccccccc-3333-4000-8000-0000000005a2";
const LEAD_WITH_LASTRO = "cccccccc-6666-4000-8000-0000000005a2";

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT_ONLY_BANT}', '${GOV_ORG}', 'So Qualificacao'),
      ('${CONTACT_WITH_LASTRO}', '${GOV_ORG}', 'Com Compromisso')
      on conflict do nothing;

    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status) values
      ('${LEAD_ONLY_BANT}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${CONTACT_ONLY_BANT}', 'So qualificacao', 'open'),
      ('${LEAD_WITH_LASTRO}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${CONTACT_WITH_LASTRO}', 'Com compromisso', 'open')
      on conflict do nothing;

    -- QUALIFICAÇÃO nos dois: quatro campos preenchidos, acima do mínimo de dois
    -- sinais substantivos que a fórmula exige.
    insert into public.lead_state (organization_id, contact_id, qualification) values
      ('${GOV_ORG}', '${CONTACT_ONLY_BANT}', '{"budget":"10k","authority":"dono","need":"sim","timeline":"mes"}'::jsonb),
      ('${GOV_ORG}', '${CONTACT_WITH_LASTRO}', '{"budget":"10k","authority":"dono","need":"sim","timeline":"mes"}'::jsonb)
      on conflict (organization_id, contact_id) do update set qualification = excluded.qualification;

    -- CHECKPOINT nos dois. As colunas commitments/objections sao JSONB
    -- (baseline linha 6661, comentadas la como string[]) e nao array Postgres:
    -- semear com chaves vira "invalid input syntax for type json". Sem o
    -- checkpoint a formula recusa
    -- por 'sem_lastro_citavel' e o caso não chegaria a existir. A diferença entre os dois leads é APENAS o
    -- conteúdo do checkpoint.
    -- A coluna seq NAO entra: e identity GENERATED ALWAYS (baseline linha 6657),
    -- e inserir valor nela morre com "cannot insert a non-DEFAULT value".
    -- Idempotencia por "where not exists" em vez de "on conflict", porque nao ha
    -- unique por contato aqui — o writer le o checkpoint de maior seq.
    insert into public.lead_checkpoints (organization_id, contact_id, commitments, objections)
    select '${GOV_ORG}', '${CONTACT_ONLY_BANT}', '[]'::jsonb, '[]'::jsonb
     where not exists (select 1 from public.lead_checkpoints
                        where organization_id = '${GOV_ORG}' and contact_id = '${CONTACT_ONLY_BANT}');
    insert into public.lead_checkpoints (organization_id, contact_id, commitments, objections)
    select '${GOV_ORG}', '${CONTACT_WITH_LASTRO}', '["ligar terca","mandar proposta"]'::jsonb, '[]'::jsonb
     where not exists (select 1 from public.lead_checkpoints
                        where organization_id = '${GOV_ORG}' and contact_id = '${CONTACT_WITH_LASTRO}');
  `);

  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from public.crm_leads where id = $1`,
    [LEAD_ONLY_BANT],
  );
  if (rows[0]?.n !== "1") {
    throw new Error(
      `o pool não está no mesmo banco que o helper psql (lead de seed não encontrado na porta ${PORT})`,
    );
  }
});

afterAll(async () => {
  await pool.end();
});

async function scoreRecorded(leadId: string) {
  const { rows } = await pool.query<{
    ai_probability: number | null;
    ai_probability_reason: string | null;
    tem_ancora: boolean;
  }>(
    `select ai_probability, ai_probability_reason,
            coalesce(ai_probability_evidence @? '$.factors[*].ancora', false) as tem_ancora
       from crm_lead_scores where lead_id = $1`,
    [leadId],
  );
  return rows[0] ?? null;
}

describe("o escritor real do score satisfaz a constraint (CRMV5W)", () => {
  it("CONTROL: with commitment, the writer records and the line comes in", async () => {


    const r = await recalculaScoreDoLead(pool, GOV_ORG, LEAD_WITH_LASTRO);
    expect(r.gravou, `o escritor recusou o caso de controle: ${r.motivo ?? "sem motivo"}`).toBe(
      true,
    );
    const row = await scoreRecorded(LEAD_WITH_LASTRO);
    expect(row?.ai_probability, "score não entrou no controle").not.toBeNull();
    expect(row?.tem_ancora, "o controle gravou sem âncora — o cenário está errado").toBe(true);
  });

  it("only qualification: the writer cannot exceed 23514 or leave the lead without a score", async () => {
    let error: unknown = null;
    const r = await recalculaScoreDoLead(pool, GOV_ORG, LEAD_ONLY_BANT).catch((e) => {
      error = e;
      return null;
    });

    expect(
      (error as { code?: string } | null)?.code,
      "o escritor tentou gravar score sem âncora e o BANCO recusou (23514): o lead fica sem " +
        "score nenhum, a tela mostra vazio e a causa só aparece no log do worker",
    ).not.toBe("23514");
    expect(error, `o escritor estourou: ${String(error)}`).toBeNull();

    const row = await scoreRecorded(LEAD_ONLY_BANT);
    if (r?.gravou) {
      expect(
        row?.tem_ancora,
        "gravou score sem nenhum fator com âncora — a constraint deveria ter recusado, " +
          "e se não recusou é a constraint que está frouxa",
      ).toBe(true);
    } else {


      expect(r?.motivo, "o escritor recusou sem dizer por quê").toBeTruthy();
    }
  });
});
