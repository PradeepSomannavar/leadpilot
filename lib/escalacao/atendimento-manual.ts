/**
 * ATENDIMENTO MANUAL PELO CANAL — o dono pegou o celular e respondeu o cliente
 * direto no WhatsApp (ou por outra plataforma ligada à mesma conta).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { normalizeTimestamp } from "@/lib/ai/elegibilidade/gate";
import { PRAZO_MAX_MINUTOS, PRAZO_MIN_MINUTOS } from "@/lib/escalacao/devolucao-automatica";


export const PRAZO_PADRAO_DO_SILENCIO_MINUTOS = 60;


export const PRAZO_DO_SILENCIO_MS = PRAZO_PADRAO_DO_SILENCIO_MINUTOS * 60 * 1000;


export function lerPrazoDoSilencioManualMinutos(settings: unknown): number {
  const routing = (settings as { routing?: unknown } | null)?.routing;
  const value = (routing as { manual_reply_silence_minutes?: unknown } | null)
    ?.manual_reply_silence_minutes;
  if (typeof value !== "number" || !Number.isFinite(value)) return PRAZO_PADRAO_DO_SILENCIO_MINUTOS;
  if (value < PRAZO_MIN_MINUTOS || value > PRAZO_MAX_MINUTOS) return PRAZO_PADRAO_DO_SILENCIO_MINUTOS;
  return Math.floor(value);
}

/**
 * O prazo da empresa, em ms. Falha ao ler (rede, RLS, organização sumida) é o
 * padrão:
 */
async function deadlineOfSilenceFromCompanyMs(
  admin: SupabaseClient,
  organizationId: string,
): Promise<number> {
  try {
    const { data, error } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) {
      logger.warn("[atendimento-manual] ajuste do prazo ilegível — vale o padrão de 60 min", {
        organization_id: organizationId,
        detail: error.message.slice(0, 160),
      });
      return PRAZO_DO_SILENCIO_MS;
    }
    const settings = (data as { settings?: unknown } | null)?.settings;
    return lerPrazoDoSilencioManualMinutos(settings) * 60 * 1000;
  } catch (err) {
    logger.warn("[atendimento-manual] leitura do ajuste do prazo lançou — vale o padrão de 60 min", {
      organization_id: organizationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
    });
    return PRAZO_DO_SILENCIO_MS;
  }
}


export const MOTIVO_ATENDIMENTO_MANUAL = "Manual support through the channel (reply outside the CRM)";


export const MOTIVO_COMANDO_OFF = "#off command sent from the phone";

export interface PausaPorAtendimentoManualInput {
  organizationId: string;
  conversationId: string;

  canal?: string;

  motivo?: string;

  duravel?: boolean;

  agora?: Date;

  avisar?: (failure: FalhaDaPausa) => void | Promise<void>;
}


export type MotivoDaPausaNaoGravada =

  | "conversa_inexistente"
  /** A linha existe, mas a escrita não é visível — nem depois da repetição. */
  | "corrida_persistente"
  /** A LEITURA falhou: não há como dizer se a conversa existe. */
  | "leitura_falhou"
  /** A ESCRITA devolveu erro (rede, RLS, constraint). */
  | "escrita_falhou"
  /** Exceção inesperada no caminho. */
  | "erro_inesperado";


export type ResultadoDaPausa =
  | { pausada: true; gravada: boolean }
  | { pausada: false; motivo: MotivoDaPausaNaoGravada; detalhe?: string };

type ConversationRead =
  | { estado: "ok"; botSilencedUntil: string | null }
  | { estado: "ausente" }
  | { estado: "erro"; detalhe: string };


async function readConversation(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<ConversationRead> {
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("bot_silenced_until")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (error) return { estado: "erro", detalhe: error.message.slice(0, 160) };
    if (data == null) return { estado: "ausente" };
    return {
      estado: "ok",
      botSilencedUntil: (data as { bot_silenced_until: string | null }).bot_silenced_until,
    };
  } catch (err) {
    return {
      estado: "erro",
      detalhe: err instanceof Error ? err.message.slice(0, 160) : "erro",
    };
  }
}

type PauseWrite =
  | { estado: "ok"; linhas: number }
  | { estado: "erro"; detalhe: string };


async function writePause(
  admin: SupabaseClient,
  input: PausaPorAtendimentoManualInput,
  recorded: string,
  motivo: string,
  now: Date,
): Promise<PauseWrite> {
  try {
    const { data, error } = await admin
      .from("conversations")
      .update({
        bot_silenced_until: recorded,
        last_handoff_at: now.toISOString(),
        last_handoff_reason: motivo,
      })
      .eq("organization_id", input.organizationId)
      .eq("id", input.conversationId)
      .select("id");
    if (error) return { estado: "erro", detalhe: error.message.slice(0, 160) };
    return { estado: "ok", linhas: data?.length ?? 0 };
  } catch (err) {
    return { estado: "erro", detalhe: err instanceof Error ? err.message.slice(0, 160) : "erro" };
  }
}


function instantOfSilence(valueLocal: string | null): number {


  const normalized = normalizeTimestamp(valueLocal);
  if (normalized === null) return Number.NEGATIVE_INFINITY;
  return normalized instanceof Date ? normalized.getTime() : normalized;
}


export async function pausarIaPorAtendimentoManualDetalhado(
  admin: SupabaseClient,
  input: PausaPorAtendimentoManualInput,
): Promise<ResultadoDaPausa> {
  const nowLocal = input.agora ?? new Date();
  const motivo = input.motivo ?? MOTIVO_ATENDIMENTO_MANUAL;

  try {

    const proposedMs = input.duravel
      ? Number.POSITIVE_INFINITY
      : nowLocal.getTime() + (await deadlineOfSilenceFromCompanyMs(admin, input.organizationId));
    const recordedLocal = input.duravel ? "infinity" : new Date(proposedMs).toISOString();

    let read = await readConversation(admin, input.organizationId, input.conversationId);



    if (read.estado === "ausente") {
      read = await readConversation(admin, input.organizationId, input.conversationId);
    }

    if (read.estado === "erro") {
      logger.warn("[atendimento-manual] leitura da conversa falhou — IA não pausada", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: read.detalhe,
      });
      return { pausada: false, motivo: "leitura_falhou", detalhe: read.detalhe };
    }
    if (read.estado === "ausente") {

      logger.error("[atendimento-manual] pausa impossível — conversa inexistente nesta organização", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        motivo: "conversa_inexistente",
      });
      return { pausada: false, motivo: "conversa_inexistente" };
    }



    if (instantOfSilence(read.botSilencedUntil) >= proposedMs) {
      return { pausada: true, gravada: false };
    }

    const primeira = await writePause(admin, input, recordedLocal, motivo, nowLocal);
    if (primeira.estado === "erro") {
      logger.warn("[atendimento-manual] pausa da IA não gravada", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: primeira.detalhe,
      });
      return { pausada: false, motivo: "escrita_falhou", detalhe: primeira.detalhe };
    }
    if (primeira.linhas > 0) {
      logger.info("[atendimento-manual] IA pausada — pessoa respondeu pelo canal", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        canal: input.canal ?? "desconhecido",
        silenciada_ate: recordedLocal,
        motivo,
      });
      return { pausada: true, gravada: true };
    }



    logger.warn(
      "[atendimento-manual] pausa da IA não gravada — nenhuma linha afetada; relendo para separar corrida de conversa inexistente",
      {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        rows: 0,
      },
    );

    const reread = await readConversation(admin, input.organizationId, input.conversationId);
    if (reread.estado === "erro") {
      logger.error("[atendimento-manual] releitura falhou depois de zero linhas — pausa NÃO garantida", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: reread.detalhe,
      });
      return { pausada: false, motivo: "leitura_falhou", detalhe: reread.detalhe };
    }
    if (reread.estado === "ausente") {


      logger.error("[atendimento-manual] conversa desapareceu entre a leitura e a escrita — pausa impossível", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        motivo: "conversa_inexistente",
      });
      return { pausada: false, motivo: "conversa_inexistente" };
    }


    const second = await writePause(admin, input, recordedLocal, motivo, nowLocal);
    if (second.estado === "erro") {
      logger.error("[atendimento-manual] repetição da pausa falhou — IA não pausada", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: second.detalhe,
      });
      return { pausada: false, motivo: "escrita_falhou", detalhe: second.detalhe };
    }
    if (second.linhas > 0) {
      logger.info("[atendimento-manual] IA pausada na repetição — corrida resolvida", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        canal: input.canal ?? "desconhecido",
        silenciada_ate: recordedLocal,
        motivo,
      });
      return { pausada: true, gravada: true };
    }

    logger.error("[atendimento-manual] pausa NÃO garantida — duas escritas sem linha afetada", {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      tentativas: 2,
      motivo: "corrida_persistente",
    });
    return { pausada: false, motivo: "corrida_persistente" };
  } catch (err) {
    const detailLocal = err instanceof Error ? err.message.slice(0, 160) : "erro";
    logger.warn("[atendimento-manual] pausa da IA lançou", {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      detail: detailLocal,
    });
    return { pausada: false, motivo: "erro_inesperado", detalhe: detailLocal };
  }
}


export async function pausarIaPorAtendimentoManual(
  admin: SupabaseClient,
  input: PausaPorAtendimentoManualInput,
): Promise<boolean> {
  const result = await pausarIaPorAtendimentoManualDetalhado(admin, input);
  if (result.pausada) return result.gravada;

  logger.error(
    "[atendimento-manual] PAUSA NÃO GARANTIDA — o chamador não pode seguir como se a IA estivesse pausada",
    {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      canal: input.canal ?? "desconhecido",
      motivo: result.motivo,
      detalhe: result.detalhe,
    },
  );

  const avisar = input.avisar;
  if (avisar) {
    try {
      await avisar({
        organizationId: input.organizationId,
        conversationId: input.conversationId,
        canal: input.canal,
        motivo: result.motivo,
        detalhe: result.detalhe,
      });
    } catch (err) {


      logger.warn("[atendimento-manual] aviso da pausa não gravada lançou", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        motivo: result.motivo,
        detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
      });
    }
  }
  return false;
}


export interface FalhaDaPausa {
  organizationId: string;
  conversationId: string;
  canal?: string;
  motivo: MotivoDaPausaNaoGravada;
  detalhe?: string;
}


export function motivoDaPausaNaoGravada(
  resultLocal: ResultadoDaPausa,
): MotivoDaPausaNaoGravada | null {
  return resultLocal.pausada ? null : resultLocal.motivo;
}


export async function pausarIaDuravelmenteDetalhado(
  admin: SupabaseClient,
  input: Omit<PausaPorAtendimentoManualInput, "duravel">,
): Promise<ResultadoDaPausa> {
  return pausarIaPorAtendimentoManualDetalhado(admin, { ...input, duravel: true });
}


export async function pausarIaDuravelmente(
  admin: SupabaseClient,
  input: Omit<PausaPorAtendimentoManualInput, "duravel">,
): Promise<boolean> {
  return pausarIaPorAtendimentoManual(admin, { ...input, duravel: true });
}
