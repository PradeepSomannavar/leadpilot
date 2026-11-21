import type { FormatoDaVoz } from '@/lib/ai/voz/formato';
import type { AgentOperationContext } from '@/lib/ai/agents/operation';
import type { JobClaim } from './queue/claim';
// Tipo SÓ (erased no build): o vocabulário de mídia do passo automático vem da
// régua única (`lib/messaging/media/midia-com-legenda.ts`) — e é `import type` …
import type { TipoDeMidiaComLegenda } from '@/lib/messaging/media/midia-com-legenda';
/** Contrato agnóstico de canal (F2-25; blueprint risco nº 1 + veredito executivo). */

/** Uma mensagem de texto a enviar ao lead. Identidade da intenção = (jobId, seq). */
export interface ChannelSendInput {
  agentOperation?: AgentOperationContext;
  jobClaim?: JobClaim;
  tenantId: string;
  leadId: string | null;
  jobId: string;
  /** posição da mensagem no turno (1..n) — com jobId forma a chave de idempotência */
  seq: number;
  /** referência da conversa no canal (conversation_id do CRM na v1) */
  conversationId: string;
  body: string;
  /** Presente = este envio é um TEMPLATE aprovado, não texto livre. */
  template?: {
    name: string;
    language: string;
    /** Valor por slot, chaveado por `slotKey` — a mesma chave da tela. */
    values: Record<string, string>;
  };
  /**
   * Presente = este envio é uma NOTA DE VOZ (Fase 6b do plano de voz,
   * `docs/superpowers/plans/2026-10-29-voz-elevenlabs.md`), não texto.
   */
  voz?: {
    textoOriginal: string;
    apiKey: string;
    voiceId: string;
    modelId?: string;
    /** mp3 (canal que converte) ou ogg/opus (canal oficial) — `lib/ai/voz/formato.ts`. */
    formato?: FormatoDaVoz;
    upload: (audio: Buffer, mimeType: string) => Promise<string>;
  };
  /** Presente = este envio é uma MÍDIA e o `body` é a legenda (pode ser vazio). */
  media?:
    | {
        storagePath: string;
        mime: string;
        /**
         * Áudio × imagem de um arquivo que já mora na pasta da conversa (catálogo,
         * apresentação). Ausente nas fotos do produto, que sempre foram imagem.
         */
        kind?: 'audio' | 'image';
        /**
         * Presente só quando o arquivo da conversa NÃO é imagem: material da
         * empresa (#4129) pode ser PDF/planilha e vai como DOCUMENTO.
         */
        type?: TipoDeMidiaComLegenda;
        /** Nome do documento para o cliente; ausente = o basename do arquivo. */
        filename?: string;
      }
    | { url: string; mime: string; type: TipoDeMidiaComLegenda };
  /** O material da empresa que ESTA mensagem carrega (#4129), quando houver. */
  materialId?: string;
}

/**
 * Desfecho do envio de UMA mensagem. Entrega at-least-once, intenção exactly-once:
 * o adapter é idempotente por (jobId, seq) + idempotencyKey.
 */
export type ChannelSendResult =
  /** enviada agora — messageId é o id da mensagem no canal/CRM */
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

/** Saúde da sessão do número no canal (o "session health" do adapter). */
export interface ChannelSessionHealth {
  /** true só quando o canal pode enviar agora (WAHA: sessão WORKING) */
  healthy: boolean;
  /** status cru do canal, para observabilidade (ex.: WORKING, SCAN_QR_CODE) */
  status: string;
  /** desde quando está neste status (epoch ms), quando conhecido */
  since: number | null;
}

/** O que o canal suporta — determina o que o runtime/guardrails podem assumir. */
export interface ChannelCapabilities {
  /**
   * true = texto livre a qualquer hora (WAHA); false = exige template aprovado
   * fora da janela de serviço (WhatsApp Cloud API).
   */
  freeformAnytime: boolean;
  /** janela de serviço em horas (Cloud API = 24; WAHA não tem janela = null) */
  serviceWindowHours: number | null;
}

/** Custo do canal por mensagem, em centavos de dólar (custo é métrica de 1ª classe). */
export interface ChannelCost {
  /** custo por mensagem enviada; WAHA = 0 (flat/infra); Cloud API = per-message */
  perMessageUsdCents: number;
  /** modelo de cobrança, para a doc/telemetria distinguir os canais */
  model: 'flat' | 'per_message';
}

/**
 * Seam de canal. NADA fora de daemon/src/edge/channel/ instancia uma
 * implementação; o runtime recebe um ChannelAdapter e fala só com
 */
export interface ChannelAdapter {
  /** id estável do canal, para log/telemetria (ex.: 'waha_via_crm'). */
  readonly channel: string;
  /** envia UMA mensagem pelo sink idempotente do canal. */
  send(input: ChannelSendInput): Promise<ChannelSendResult>;
  /**
   * saúde da sessão do número. Regra dura nº 4: message-plane NUNCA fala com o
   * canal direto — a implementação lê o espelho durável do watchdog (F2-14).
   */
  sessionHealth(channelSessionId: string): Promise<ChannelSessionHealth>;
  /** Acende o "digitando…" na conversa, antes da 1ª mensagem do turno. */
  signalTyping?(input: { tenantId: string; conversationId: string }): Promise<void>;
  /** o que o canal suporta agora (estático por canal na v1). */
  capabilities(): ChannelCapabilities;
  /** custo por mensagem do canal. */
  costPerMessage(): ChannelCost;
}
