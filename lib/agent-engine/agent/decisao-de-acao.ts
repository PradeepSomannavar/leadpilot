/**
 * A CHAMADA DE DECISÃO da `ai_decide` (#1970) — a metade que fala com o
 * modelo.
 */
import type pg from 'pg';

import { env } from '@/lib/env';

import { getRequestPool } from '../db/request-pool';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import { llmEdgeConfigFromEnv } from '../edge/llm/credentials';
import {
  interpretarDecisao,
  montarMensagemDaDecisao,
  type DecisaoDeAcao,
  type EntradaDaDecisao,
} from '@/lib/automation/decider';

/** O ponto de custo reapontado — ver o cabeçalho deste arquivo. */
const PONTO_DAS_AUTOMACOES = 'automation_ai_message';

/**
 * Teto de saída da decisão: é UM id em JSON, não texto. Sem teto, um modelo
 * em modo de raciocínio gasta o orçamento da org para escrever a justificativa …
 */
const TETO_DE_SAIDA = 300;

export interface EntradaDaDecisaoDeAcao extends EntradaDaDecisao {
  /** Organização dona da regra — de onde sai o custo e a chave. */
  tenantId: string;
  /** Contato/negócio do contexto, quando existe — `leadId` do seam. */
  leadId?: string | null;
}

/** Pergunta ao modelo e devolve a ESCOLHA (ou o motivo de não haver escolha). */
export async function decidirAcao(entrada: EntradaDaDecisaoDeAcao): Promise<DecisaoDeAcao> {
  const pool: pg.Pool = getRequestPool();
  const cfg: LlmEdgeConfig = llmEdgeConfigFromEnv(env);

  const { result } = await runModelCall(pool, cfg, {
    tenantId: entrada.tenantId,
    leadId: entrada.leadId ?? null,
    jobId: null,
    purpose: PONTO_DAS_AUTOMACOES,
    messages: [{ role: 'user', content: montarMensagemDaDecisao(entrada) }],
    maxOutputTokens: TETO_DE_SAIDA,
  });

  return interpretarDecisao(result.text, entrada.opcoes);
}
