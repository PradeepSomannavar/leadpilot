
import { Pool } from "pg";

import { getLeadContext } from "../lib/agent-engine/edge/crm/get-lead-context";
import { carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

carimbar([
  "tests/sonda-decisao-chega-no-agente.ts",
  "lib/agent-engine/edge/crm/get-lead-context.ts",
  "app/api/v1/leads/[id]/next-action/route.ts",
]);

const DB = carregarEnvLocal().SUPABASE_DB_URL!;

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: DB });
  try {


    const { rows } = await pool.query<{
      organization_id: string;
      contact_id: string;
      type: string;
      reason: string;
    }>(
      `select organization_id, contact_id, type, reason
       from crm_lead_activities
       where type in ('next_action_approved', 'next_action_dismissed')
       order by performed_at desc
       limit 1`,
    );
    const decided = rows[0];
    if (!decided) throw new Error("nenhuma decisão humana no banco — rode a sonda-proxima-acao antes");
    console.info(`decisão registrada: ${decided.type} — "${decided.reason}"`);

    const result = await getLeadContext(
      pool,
      {} as never,
      { tenantId: decided.organization_id, leadId: decided.contact_id, fuso: "America/Sao_Paulo" },
      { historyLimit: 20, maxTokens: 1_000 },
    );
    if (!result.ok) throw new Error(`getLeadContext falhou: ${result.error.message}`);



    const decision = result.context.last_human_decision ?? null;
    const keyPresent = "last_human_decision" in result.context;
    const serializado = JSON.stringify(result.context);

    console.info(
      `1. o contexto do turno traz a decisão: ${decision !== null} (chave presente: ${keyPresent})`,
    );
    if (decision) {
      console.info(`   ação: "${decision.action}"`);
      console.info(`   decisão: ${decision.decision} · quando: ${decision.at}`);
    }


    const inPayload = decision !== null && serializado.includes(decision.action);
    console.info(`2. a ação aparece no payload que vai ao modelo: ${inPayload}`);
    console.info(`   (payload com ${result.tokenCount} tokens estimados)`);

    const expected =
      decided.type === "next_action_approved" ? "approved" : "dismissed";
    const coerente = decision?.decision === expected;
    console.info(`3. o sentido da decisão bate com o que o humano fez: ${coerente}`);

    const passou = keyPresent && decision !== null && inPayload && coerente;
    console.info(
      passou
        ? "PASS   a decisão humana chega no turno do agente"
        : "FALHA  a decisão não chega — o agente reproporia o que foi negado",
    );
    if (!passou) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

void main();
