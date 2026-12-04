
import { normalizarChaveDeOrcamento } from "@/lib/agent-engine/edge/llm/orcamento";

import {
  carregarComportamento,
  type ComportamentoDaInstalacao,
  type DivulgacaoDePagamento,
} from "./comportamento";


export interface ExecutorDeSql {
  query: (
    text: string,
    values?: unknown[],
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

const COLUMNS =
  "orcamento_de_ia, exigir_assinatura_no_webhook, divulgacao_de_pagamento, promessa_semantica";

const SQL = `select ${COLUMNS} from public.platform_settings where id = 1`;


export async function carregarComportamentoPorPool(
  pool: ExecutorDeSql,
  threshold: ComportamentoDaInstalacao,
): Promise<ComportamentoDaInstalacao> {
  return carregarComportamento(async () => {
    const { rows } = await pool.query(SQL);
    return rows[0] ?? null;
  }, threshold);
}


export function pisoDoComportamentoDoMotor(env: {
  AI_BUDGET_ENFORCEMENT?: string;
  DISCLOSURE_MODE: DivulgacaoDePagamento;
  PROMISE_SEMANTIC_ENABLED: boolean;
}): ComportamentoDaInstalacao {
  return {
    orcamento_de_ia: normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT),
    exigir_assinatura_no_webhook: false,
    divulgacao_de_pagamento: env.DISCLOSURE_MODE,
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED,
  };
}
