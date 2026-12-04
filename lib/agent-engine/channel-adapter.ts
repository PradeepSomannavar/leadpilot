import type { FormatoDaVoz } from '@/lib/ai/voz/formato';
import type { AgentOperationContext } from '@/lib/ai/agents/operation';
import type { JobClaim } from './queue/claim';


import type { TipoDeMidiaComLegenda } from '@/lib/messaging/media/midia-com-legenda';



export interface ChannelSendInput {
  agentOperation?: AgentOperationContext;
  jobClaim?: JobClaim;
  tenantId: string;
  leadId: string | null;
  jobId: string;

  seq: number;

  conversationId: string;
  body: string;

  template?: {
    name: string;
    language: string;

    values: Record<string, string>;
  };

  voz?: {
    textoOriginal: string;
    apiKey: string;
    voiceId: string;
    modelId?: string;

    formato?: FormatoDaVoz;
    upload: (audio: Buffer, mimeType: string) => Promise<string>;
  };

  media?:
    | {
        storagePath: string;
        mime: string;

        kind?: 'audio' | 'image';

        type?: TipoDeMidiaComLegenda;

        filename?: string;
      }
    | { url: string; mime: string; type: TipoDeMidiaComLegenda };

  materialId?: string;
}


export type ChannelSendResult =

  | { kind: 'sent'; idempotencyKey: string; messageId: string }
  /** replay pós-crash: já estava aceita, nada reenviado */
  | { kind: 'already_sent'; idempotencyKey: string; messageId: string | null }
  /** canal aceitou e SEGURA (sessão fora do ar) — reagendar, nunca dropar */
  | { kind: 'queued'; idempotencyKey: string; messageId: string | null }
  /** veto PERMANENTE de negócio (opt-out/is_blocked, irrevogável — regra dura nº 2) */
  | { kind: 'blocked'; idempotencyKey: string }
  /** o canal registrou a mensagem como falha (retry consome tentativa) */
  | { kind: 'failed'; idempotencyKey: string; messageId: string | null }
  /** transporte/tool indisponível (transiente) — o job re-tenta com a MESMA key */
  | { kind: 'unavailable'; reason: string };


export interface ChannelSessionHealth {

  healthy: boolean;

  status: string;

  since: number | null;
}


export interface ChannelCapabilities {

  freeformAnytime: boolean;

  serviceWindowHours: number | null;
}


export interface ChannelCost {

  perMessageUsdCents: number;

  model: 'flat' | 'per_message';
}


export interface ChannelAdapter {

  readonly channel: string;

  send(input: ChannelSendInput): Promise<ChannelSendResult>;
  /**
   * saúde da sessão do número. Regra dura nº 4: message-plane NUNCA fala com o
   * canal direto — a implementação lê o espelho durável do watchdog (F2-14).
   */
  sessionHealth(channelSessionId: string): Promise<ChannelSessionHealth>;

  signalTyping?(input: { tenantId: string; conversationId: string }): Promise<void>;

  capabilities(): ChannelCapabilities;

  costPerMessage(): ChannelCost;
}
