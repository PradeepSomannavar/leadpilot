/**
 * A DECISÃO "O AGENTE FALA NESTE TURNO?" — Fase 6b do plano de voz
 * (`docs/superpowers/plans/2026-10-29-voz-elevenlabs.md`).
 */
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
  /** O que o canal da conversa faz com áudio — e daí o FORMATO da síntese: */
  voiceNote: ChannelCapabilities['voiceNote'];
  /** `messages.type` da mensagem inbound que disparou o turno — `null` quando não há (ex.: follow-up proativo). */
  inboundType: string | null;
  /**
   * O TEXTO do turno (#4345) — o que o cliente escreveu, já composto por
   * `corpoDaMensagem` (num áudio, a transcrição;
   */
  inboundText?: string | null;
  /**
   * Os textos do cliente na CONVERSA (#4345), do mais antigo ao mais recente,
   * como `textosDoClienteNoHistorico` devolve — o pedido de áudio feito duas …
   */
  inboundTexts?: readonly (string | null | undefined)[];
  /**
   * A voz PRÓPRIA deste agente (`ai_agents.config.voz_voice_id`, #4228) — a
   * escolha que a tela do agente grava.
   */
  vozVoiceId?: string | null;
  /**
   * Config do ambiente desta instalação — a MESMA `deps.llmCfg` que o turno
   * já usa para o `runModelCall` de chat.
   */
  cfg: LlmEdgeConfig;
  /** Para a linha de `llm_calls` ficar tão rica quanto a de um turno de chat recusado por orçamento. */
  leadId?: string | null;
  jobId?: string | null;
  agentId?: string | null;
}

export interface VozResolvidaDoTurno {
  apiKey: string;
  voiceId: string;
  modelId?: string;
  /** O formato que ESTE canal entrega como nota de voz. */
  formato: FormatoDaVoz;
}

/** `organizations.settings->'voz'` — mesmo padrão jsonb de `settings->'llm'`. */
interface VozSettings {
  voice_id?: string;
  model_id?: string;
}

/** "O agente fala NESTE turno?" — os quatro comportamentos de `voz_quando`. */
function deveFalar(
  vozQuando: VozQuando,
  inboundType: string | null,
  inboundTexts: readonly (string | null | undefined)[],
): boolean {
  if (vozQuando === 'nunca') return false;
  if (vozQuando === 'sempre') return true;
  if (vozQuando === 'quando_pede') {
    // A CONVERSA, não a mensagem: o pedido feito duas mensagens atrás continua
    // valendo, e um "prefiro texto" posterior derruba (lerPedidoDeAudio).
    const pedido = lerPedidoDeAudio(inboundTexts);
    if (pedido === 'texto') return false;
    return pedido === 'audio' || inboundType === 'audio';
  }
  // 'espelhar': só quando o CLIENTE mandou áudio nesta mensagem.
  return inboundType === 'audio';
}

/** O BLOCO QUE AVISA O MODELO DE QUE A RESPOSTA VAI SER OUVIDA. */
export const BLOCO_DA_RESPOSTA_FALADA =
  `## This reply will go out as a VOICE NOTE
The customer will HEAR what you send with send_message: the voice is generated from your text. Write to be heard, in the conversation's language:
- short: at most about 20 seconds of speech (around 300 characters);
- one idea at a time, with simple sentences, like a WhatsApp audio;
- no lists, bullet points, emojis, acronyms or symbols; numbers and prices written as they're spoken;
- if it makes sense, finish with ONE question.
A link, long address or data to copy doesn't fit in audio: if you need to send it, send it in writing.`;

/** O bloco da resposta falada, ou `null` quando este turno sai em texto. */
export function blocoDaRespostaFalada(voz: VozResolvidaDoTurno | null): string | null {
  return voz ? BLOCO_DA_RESPOSTA_FALADA : null;
}

export async function resolverVozDoTurno(
  input: ResolverVozDoTurnoInput,
): Promise<VozResolvidaDoTurno | null> {
  if (!input.vozEnabled) return null;
  // O canal da conversa não entrega nota de voz nossa (Instagram/Facebook):
  const formato = formatoDaVozParaCanal(input.voiceNote);
  if (formato === null) return null;
  const textosDaConversa =
    input.inboundTexts ?? (input.inboundText === undefined ? [] : [input.inboundText]);
  if (!deveFalar(input.vozQuando, input.inboundType, textosDaConversa)) return null;

  try {
    const { rows } = await input.pool.query<{ settings: Record<string, unknown> | null }>(
      'select settings from organizations where id = $1',
      [input.tenantId],
    );
    const voz = (rows[0]?.settings?.voz ?? {}) as VozSettings;
    // A voz do AGENTE vence a da organização; sem ela, cai na da organização —
    // exatamente o valor que esta função devolvia antes de existir voz por …
    const vozDoAgente = typeof input.vozVoiceId === "string" ? input.vozVoiceId.trim() : "";
    const voiceId = vozDoAgente !== "" ? vozDoAgente : voz.voice_id;
    if (!voiceId) {
      // Ninguém escolheu uma voz ainda (não há tela — Fase 7). `voz_enabled`
      // só chega a `true` hoje por quem edita o banco direto, e essa pessoa …
      logger.warn('[voz-do-turno] voz_enabled sem voice_id (nem do agente, nem da organização) — respondendo em texto', {
        organization_id: input.tenantId,
      });
      return null;
    }

    const elevenlabs = await resolveOrgLlmConfig(input.pool, input.cfg, input.tenantId, {
      provider: 'elevenlabs',
    });

    const modelId = voz.model_id ?? 'eleven_multilingual_v2';
    const orcamentoInput: RastroDaChamada = {
      tenantId: input.tenantId,
      leadId: input.leadId ?? null,
      jobId: input.jobId ?? null,
      agentId: input.agentId ?? null,
    };
    // ═══ O MESMO TETO QUE O CHAT JÁ RESPEITA ═══
    await aplicarOrcamento({
      db: input.pool,
      organizationId: input.tenantId,
      orcamentoDaConfig: elevenlabs.orcamento,
      orcamentoIndisponivelPorque: elevenlabs.orcamentoIndisponivelPorque,
      // A tela de admin (comportamento da instalação) vence o env, como no chat.
      chave: chaveDeOrcamentoDaInstalacao(input.cfg.budgetEnforcement ?? 'on'),
      // O teto do plano só vincula a chave da INSTALAÇÃO — mesmo critério do chat.
      origemDaChave: elevenlabs.origemDaChave,
      purpose: 'sintese_de_voz',
      provider: 'elevenlabs',
      model: modelId,
      origem: 'fixo_do_produto',
      input: orcamentoInput,
    });

    return {
      apiKey: elevenlabs.apiKey,
      voiceId,
      modelId,
      formato,
    };
  } catch (err) {
    if (err instanceof LlmBudgetExceededError) {
      // O aviso crítico já abriu na Central (dentro de `aplicarOrcamento`) —
      // aqui só cai para texto, como qualquer outra razão de não falar.
      logger.warn('[voz-do-turno] orçamento de IA esgotado — respondendo em texto', {
        organization_id: input.tenantId,
      });
      return null;
    }
    // `LlmNotConfiguredError` (sem credencial) e qualquer falha de rede caem
    // aqui igual — a resposta para o chamador é a MESMA: fale em texto agora.
    logger.warn('[voz-do-turno] não consegui resolver voz para este turno — respondendo em texto', {
      organization_id: input.tenantId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
