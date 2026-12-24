import type pg from 'pg';
import { costCents } from '@/lib/agent-engine/edge/llm/pricing';
import type { JevChoice } from '@/lib/ai/decision/router';
import type { TurnAgentResolution } from './resolve-turn-agent';
import { logger } from '@/lib/logger';


const ROUTER_MODE_DB = {
  tradicional_comparacao: 'traditional_comparison',
  jev_comparacao: 'jev_comparison',
  jev_sob_demanda: 'jev_on_demand',
} as const;

const ROUTER_ORIGIN_DB = {
  tradicional: 'traditional',
  jev: 'jev',
  reserva: 'fallback',
} as const;

const ROUTER_FALLBACK_REASON_DB = {
  falha_jev: 'jev_failure',
  baixa_confianca: 'low_confidence',
  sem_intencao: 'no_intent',
  intencao_invalida: 'invalid_intent',
} as const;

export async function recordRouterDecision(db: pg.Pool, data: {
  organizationId: string;
  routerId: string;
  conversationId: string;
  messageId: string | null;
  jobId: string;
  modo: 'tradicional_comparacao' | 'jev_comparacao' | 'jev_sob_demanda';
  contextMessageCount: number;
  origem: 'tradicional' | 'jev' | 'reserva';
  motivoReserva: 'falha_jev' | 'baixa_confianca' | 'sem_intencao' | 'intencao_invalida' | null;
  intentJev: string | null;
  intentTradicional: string | null;
  jev: JevChoice | null;
  jevSolicitado: boolean;
  chamouTradicional: boolean;
  resultado: TurnAgentResolution;
  tempoTotalMs: number;
}): Promise<void> {
  try {
    let costTraditional: number | null = 0;
    if (data.chamouTradicional) {
      const { rows } = await db.query<{ cost_cents: string | number | null }>(
        `select cost_cents from public.llm_calls
         where organization_id=$1 and job_id=$2 and purpose='intent_router' and provider<>'typesafe'
         order by created_at desc limit 1`,
        [data.organizationId, data.jobId],
      );
      costTraditional = rows[0]?.cost_cents == null ? null : Number(rows[0].cost_cents);
    }
    const costJev = !data.jevSolicitado ? 0 : data.jev === null ? null : costCents(data.jev.modelo, {
      inputTokens: data.jev.tokensDeEntrada,
      outputTokens: data.jev.tokensDeSaida,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    await db.query(
      `insert into public.jev_router_decisions
       (organization_id,router_id,conversation_id,message_id,job_id,mode,context_message_count,
        origin,fallback_reason,jev_intent,traditional_intent,final_intent,final_agent_id,
        final_confidence,jev_model,jev_cost_cents,traditional_cost_cents,incomplete_cost,total_time_ms)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       on conflict (organization_id,router_id,message_id) where message_id is not null do nothing`,
      [data.organizationId,data.routerId,data.conversationId,data.messageId,data.jobId,
        ROUTER_MODE_DB[data.modo],data.contextMessageCount,ROUTER_ORIGIN_DB[data.origem],
        data.motivoReserva === null ? null : ROUTER_FALLBACK_REASON_DB[data.motivoReserva],data.intentJev,
        data.intentTradicional,data.resultado.intentName,data.resultado.config?.agentId ?? null,
        data.resultado.confidence,data.jev?.modelo ?? null,costJev,costTraditional,
        costJev === null || costTraditional === null,data.tempoTotalMs],
    );
  } catch {

    logger.warn('Não foi possível registrar a decisão do roteador', {
      organization_id: data.organizationId, router_id: data.routerId,
    });
  }
}
