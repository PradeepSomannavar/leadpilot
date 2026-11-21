/** O QUE A AUTOMAÇÃO REPORTA DEPOIS DE PEDIR UM ENVIO. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import type { ActionResultDetail } from "@/lib/automation/types";
import { fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";

/** O subconjunto de `messages` de que a tradução precisa. */
export interface MensagemEnviada {
  id: string;
  status: string;
  error_code?: string | null;
  error_message?: string | null;
  metadata?: Record<string, unknown> | null;
}

/** Estados em que a mensagem SAIU. `sent` é o que o adapter confirma. */
const SAIU = new Set(["sent", "delivered", "read"]);


/** Traduz o estado REAL da mensagem no desfecho que a automação registra. */
export function desfechoDoEnvio(
  tipo: string,
  mensagem: MensagemEnviada,
): ActionResultDetail {
  const base = { message_id: mensagem.id };

  if (SAIU.has(mensagem.status)) {
    return { type: tipo, status: "success", detail: base };
  }

  if (mensagem.status === "queued") {
    const motivo =
      typeof mensagem.metadata?.queued_reason === "string"
        ? mensagem.metadata.queued_reason
        : "aguardando_o_canal";
    return {
      type: tipo,
      status: "postponed",
      detail: {
        ...base,
        reason: motivo,
        explicacao:
          fraseDaFalhaDeCanal(motivo) ??
          "The message is queued and will go out as soon as the channel accepts it.",
      },
    };
  }

  // `failed` e qualquer estado inesperado caem aqui: o desconhecido não pode
  // virar sucesso por omissão (falha ABERTA na informação).
  const codigo = mensagem.error_code ?? mensagem.status;
  return {
    type: tipo,
    status: "failed",
    error:
      fraseDaFalhaDeCanal(mensagem.error_code) ??
      mensagem.error_message ??
      `The message didn't go out (${codigo}).`,
    detail: { ...base, error_code: mensagem.error_code ?? null, status: mensagem.status },
  };
}

/**
 * O caminho completo que as DUAS ações de envio usam: traduz o desfecho, anexa
 * a conversa, e — só quando a mensagem morreu — abre o aviso na Central.
 */
export async function reportarEnvio(
  ctx: { admin: SupabaseClient; organizationId: string; ruleName: string },
  tipo: string,
  mensagem: MensagemEnviada,
  conversationId: string,
): Promise<ActionResultDetail> {
  const desfecho = desfechoDoEnvio(tipo, mensagem);
  desfecho.detail = { ...(desfecho.detail ?? {}), conversation_id: conversationId };

  if (desfecho.status === "failed") {
    await avisarEnvioQueFalhou(ctx.admin, {
      organizationId: ctx.organizationId,
      ruleName: ctx.ruleName,
      conversationId,
      motivo: desfecho.error ?? "The message didn't go out.",
    });
  }
  return desfecho;
}

/** A falha PRECISA alcançar alguém que não está olhando a aba Atividade. */
/** Quanto tempo um aviso ABERTO desta classe silencia os seguintes. */
const JANELA_DE_SILENCIO_MS = 15 * 60_000;

export async function avisarEnvioQueFalhou(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    ruleName: string;
    conversationId?: string | null;
    motivo: string;
  },
  agora: Date = new Date(),
): Promise<void> {
  // Casa com o índice parcial `idx_agent_inbox_items_open`
  // (organization_id, created_at desc) where status = 'open'.
  const desde = new Date(agora.getTime() - JANELA_DE_SILENCIO_MS).toISOString();
  const { data: jaAvisado, error: erroDaBusca } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", entrada.organizationId)
    .eq("kind", "message_send_stuck")
    .eq("status", "open")
    .gte("created_at", desde)
    .limit(1);

  // Falha ABERTA: se a busca quebrou, o aviso SAI. Entre repetir um aviso e
  // engolir o único sinal de que o cliente não recebeu a mensagem, repetir é o …
  if (erroDaBusca) {
    logger.warn("[automation] não deu para checar aviso repetido — avisando assim mesmo", {
      organization_id: entrada.organizationId,
      causa: erroDaBusca.message,
    });
  } else if (jaAvisado !== null && jaAvisado.length > 0) {
    return;
  }

  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: entrada.organizationId,
    kind: "message_send_stuck",
    severity: "critical",
    title: "An automation couldn't reach the customer",
    body:
      `The automation "${entrada.ruleName}" triggered and the message didn't arrive. ${entrada.motivo} Nothing was resent automatically — resending without knowing the cause risks sending the same message twice.`,
    ref_kind: entrada.conversationId ? "conversation" : null,
    ref_id: entrada.conversationId ?? null,
  });
  if (error) {
    logger.error("[automation] aviso de envio falho não entrou na Central", {
      organization_id: entrada.organizationId,
      error: error.message,
    });
  }
}
