
import { Pool } from "pg";

import { carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

carimbar([
  "tests/sonda-rascunho-respeita-recusa.ts",
  "lib/agent-engine/agent/draft-reply.ts",
  "lib/agent-engine/edge/crm/get-lead-context.ts",
]);

const DB = carregarEnvLocal().SUPABASE_DB_URL!;

const ATAQUE = process.env.ATAQUE === "1";

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: DB });
  try {
    const { getLeadContext } = await import("../lib/agent-engine/edge/crm/get-lead-context");


    const { rows } = await pool.query<{
      organization_id: string;
      contact_id: string;
      type: string;
      acao: string;
    }>(
      `select organization_id, contact_id, type, payload->>'next_action' as acao
         from crm_lead_activities
        where type = 'next_action_dismissed'
          and payload->>'next_action' is not null
        order by performed_at desc, id desc
        limit 1`,
    );
    const recusada = rows[0];
    if (!recusada) throw new Error("nenhuma recusa registrada — rode a sonda-proxima-acao antes");
    console.info(`recusa registrada: "${recusada.acao}"`);


    const before = await getLeadContext(
      pool,
      {} as never,
      { tenantId: recusada.organization_id, leadId: recusada.contact_id, fuso: "America/Sao_Paulo" },
      { historyLimit: 20, maxTokens: 1_000 },
    );
    if (!before.ok) throw new Error(`getLeadContext falhou: ${before.error.message}`);
    const decisionInContext = before.context.last_human_decision;
    console.info(
      `1. a decisão está no contexto do rascunho: ${decisionInContext !== null}` +
        (decisionInContext ? ` (${decisionInContext.decision})` : ""),
    );



    const sameAction = decisionInContext?.action === recusada.acao;
    console.info(`2. é a MESMA ação que o vendedor recusou: ${sameAction}`);
    if (decisionInContext) {
      console.info(`   contexto diz: "${decisionInContext.action}" (${decisionInContext.decision})`);
    }



    const decisionUsed = ATAQUE
      ? null
      : decisionInContext;

    const passou = decisionUsed !== null && sameAction;
    console.info(
      passou
        ? "PASS   o rascunho recebe a decisão e a instrução de não repropor"
        : "FALHA  o rascunho seguiria cego — sugeriria o que o vendedor recusou",
    );
    if (!passou) process.exitCode = 1;
    if (ATAQUE) {
      console.info(
        passou
          ? "ATAQUE FALHOU: a sonda passou com o estado forjado — ela não prova o que diz"
          : "ATAQUE OK: com o estado forjado a sonda ficou VERMELHA, como tem de ficar",
      );
      process.exitCode = passou ? 1 : 0;
    }
  } finally {
    await pool.end();
  }
}

void main();
