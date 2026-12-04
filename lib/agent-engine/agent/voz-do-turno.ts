
import type pg from 'pg';

import { resolveOrgLlmConfig, type LlmEdgeConfig } from '../edge/llm/credentials';
import { aplicarOrcamento, LlmBudgetExceededError, type RastroDaChamada } from '../edge/llm/run-model-call';
import { chaveDeOrcamentoDaInstalacao } from '@/lib/instalacao/comportamento';
import { logger } from '@/lib/logger';
import type { ChannelCapabilities } from '@/lib/channels/types';
import { formatoDaVozParaCanal, type FormatoDaVoz } from '@/lib/ai/voz/formato';
import { lerPedidoDeAudio } from './pedido-de-audio';

export type VozQuando = 'nunca' | 'espelhar' | 'sempre' | 'quando_pede';

export interface ResolverVozDoTurnoInput {
  pool: pg.Pool;
  tenantId: string;
  vozEnabled: boolean;
  vozQuando: VozQuando;

  voiceNote: ChannelCapabilities['voiceNote'];

  inboundType: string | null;

  inboundText?: string | null;

  inboundTexts?: readonly (string | null | undefined)[];

  vozVoiceId?: string | null;

  cfg: LlmEdgeConfig;

  leadId?: string | null;
  jobId?: string | null;
  agentId?: string | null;
}

export interface VozResolvidaDoTurno {
  apiKey: string;
  voiceId: string;
  modelId?: string;

  formato: FormatoDaVoz;
}


interface VozSettings {
  voice_id?: string;
  model_id?: string;
}


function shouldSpeak(
  voiceWhen: VozQuando,
  inboundType: string | null,
  inboundTexts: readonly (string | null | undefined)[],
): boolean {
  if (voiceWhen === 'nunca') return false;
  if (voiceWhen === 'sempre') return true;
  if (voiceWhen === 'quando_pede') {


    const request = lerPedidoDeAudio(inboundTexts);
    if (request === 'texto') return false;
    return request === 'audio' || inboundType === 'audio';
  }

  return inboundType === 'audio';
}


export const BLOCO_DA_RESPOSTA_FALADA =
  `## This reply will go out as a VOICE NOTE
The customer will HEAR what you send with send_message: the voice is generated from your text. Write to be heard, in the conversation's language:
- short: at most about 20 seconds of speech (around 300 characters);
- one idea at a time, with simple sentences, like a WhatsApp audio;
- no lists, bullet points, emojis, acronyms or symbols; numbers and prices written as they're spoken;
- if it makes sense, finish with ONE question.
A link, long address or data to copy doesn't fit in audio: if you need to send it, send it in writing.`;


export function blocoDaRespostaFalada(voice: VozResolvidaDoTurno | null): string | null {
  return voice ? BLOCO_DA_RESPOSTA_FALADA : null;
}

export async function resolverVozDoTurno(
  input: ResolverVozDoTurnoInput,
): Promise<VozResolvidaDoTurno | null> {
  if (!input.vozEnabled) return null;

  const format = formatoDaVozParaCanal(input.voiceNote);
  if (format === null) return null;
  const textsFromConversation =
    input.inboundTexts ?? (input.inboundText === undefined ? [] : [input.inboundText]);
  if (!shouldSpeak(input.vozQuando, input.inboundType, textsFromConversation)) return null;

  try {
    const { rows } = await input.pool.query<{ settings: Record<string, unknown> | null }>(
      'select settings from organizations where id = $1',
      [input.tenantId],
    );
    const voiceLocal = (rows[0]?.settings?.voz ?? {}) as VozSettings;


    const voiceOfAgent = typeof input.vozVoiceId === "string" ? input.vozVoiceId.trim() : "";
    const voiceId = voiceOfAgent !== "" ? voiceOfAgent : voiceLocal.voice_id;
    if (!voiceId) {


      logger.warn('[voz-do-turno] voz_enabled sem voice_id (nem do agente, nem da organização) — respondendo em texto', {
        organization_id: input.tenantId,
      });
      return null;
    }

    const elevenlabs = await resolveOrgLlmConfig(input.pool, input.cfg, input.tenantId, {
      provider: 'elevenlabs',
    });

    const modelId = voiceLocal.model_id ?? 'eleven_multilingual_v2';
    const budgetInput: RastroDaChamada = {
      tenantId: input.tenantId,
      leadId: input.leadId ?? null,
      jobId: input.jobId ?? null,
      agentId: input.agentId ?? null,
    };

    await aplicarOrcamento({
      db: input.pool,
      organizationId: input.tenantId,
      orcamentoDaConfig: elevenlabs.orcamento,
      orcamentoIndisponivelPorque: elevenlabs.orcamentoIndisponivelPorque,

      chave: chaveDeOrcamentoDaInstalacao(input.cfg.budgetEnforcement ?? 'on'),

      origemDaChave: elevenlabs.origemDaChave,
      purpose: 'sintese_de_voz',
      provider: 'elevenlabs',
      model: modelId,
      origem: 'fixo_do_produto',
      input: budgetInput,
    });

    return {
      apiKey: elevenlabs.apiKey,
      voiceId,
      modelId,
      formato: format,
    };
  } catch (err) {
    if (err instanceof LlmBudgetExceededError) {


      logger.warn('[voz-do-turno] orçamento de IA esgotado — respondendo em texto', {
        organization_id: input.tenantId,
      });
      return null;
    }


    logger.warn('[voz-do-turno] não consegui resolver voz para este turno — respondendo em texto', {
      organization_id: input.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
