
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


const POINT_OF_AUTOMATIONS = 'automation_ai_message';


const CAP_OF_OUTPUT = 300;

export interface EntradaDaDecisaoDeAcao extends EntradaDaDecisao {

  tenantId: string;

  leadId?: string | null;
}


export async function decidirAcao(input: EntradaDaDecisaoDeAcao): Promise<DecisaoDeAcao> {
  const pool: pg.Pool = getRequestPool();
  const cfg: LlmEdgeConfig = llmEdgeConfigFromEnv(env);

  const { result } = await runModelCall(pool, cfg, {
    tenantId: input.tenantId,
    leadId: input.leadId ?? null,
    jobId: null,
    purpose: POINT_OF_AUTOMATIONS,
    messages: [{ role: 'user', content: montarMensagemDaDecisao(input) }],
    maxOutputTokens: CAP_OF_OUTPUT,
  });

  return interpretarDecisao(result.text, input.opcoes);
}
