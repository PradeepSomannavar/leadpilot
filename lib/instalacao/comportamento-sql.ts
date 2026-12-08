
import { normalizeBudgetKey } from "@/lib/agent-engine/edge/llm/orcamento";

import {
  loadBehavior,
  type InstallationBehavior,
  type PaymentDisclosure,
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


export async function loadBehaviorByPool(
  pool: ExecutorDeSql,
  threshold: InstallationBehavior,
): Promise<InstallationBehavior> {
  return loadBehavior(async () => {
    const { rows } = await pool.query(SQL);
    return rows[0] ?? null;
  }, threshold);
}


export function engineBehaviorFallback(env: {
  AI_BUDGET_ENFORCEMENT?: string;
  DISCLOSURE_MODE: PaymentDisclosure;
  PROMISE_SEMANTIC_ENABLED: boolean;
}): InstallationBehavior {
  return {
    orcamento_de_ia: normalizeBudgetKey(env.AI_BUDGET_ENFORCEMENT),
    exigir_assinatura_no_webhook: false,
    divulgacao_de_pagamento: env.DISCLOSURE_MODE,
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED,
  };
}
