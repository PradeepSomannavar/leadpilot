
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import type { ActionResultDetail } from "@/lib/automation/types";
import { fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";


export interface MensagemEnviada {
  id: string;
  status: string;
  error_code?: string | null;
  error_message?: string | null;
  metadata?: Record<string, unknown> | null;
}


const LEFT = new Set(["sent", "delivered", "read"]);



export function desfechoDoEnvio(
  type: string,
  message: MensagemEnviada,
): ActionResultDetail {
  const base = { message_id: message.id };

  if (LEFT.has(message.status)) {
    return { type: type, status: "success", detail: base };
  }

  if (message.status === "queued") {
    const reason =
      typeof message.metadata?.queued_reason === "string"
        ? message.metadata.queued_reason
        : "aguardando_o_canal";
    return {
      type: type,
      status: "postponed",
      detail: {
        ...base,
        reason: reason,
        explicacao:
          fraseDaFalhaDeCanal(reason) ??
          "The message is queued and will go out as soon as the channel accepts it.",
      },
    };
  }



  const code = message.error_code ?? message.status;
  return {
    type: type,
    status: "failed",
    error:
      fraseDaFalhaDeCanal(message.error_code) ??
      message.error_message ??
      `The message didn't go out (${code}).`,
    detail: { ...base, error_code: message.error_code ?? null, status: message.status },
  };
}


export async function reportarEnvio(
  ctx: { admin: SupabaseClient; organizationId: string; ruleName: string },
  type: string,
  message: MensagemEnviada,
  conversationId: string,
): Promise<ActionResultDetail> {
  const outcome = desfechoDoEnvio(type, message);
  outcome.detail = { ...(outcome.detail ?? {}), conversation_id: conversationId };

  if (outcome.status === "failed") {
    await avisarEnvioQueFalhou(ctx.admin, {
      organizationId: ctx.organizationId,
      ruleName: ctx.ruleName,
      conversationId,
      motivo: outcome.error ?? "The message didn't go out.",
    });
  }
  return outcome;
}



const WINDOW_OF_SILENCE_MS = 15 * 60_000;

export async function avisarEnvioQueFalhou(
  admin: SupabaseClient,
  entry: {
    organizationId: string;
    ruleName: string;
    conversationId?: string | null;
    motivo: string;
  },
  now: Date = new Date(),
): Promise<void> {

  // (organization_id, created_at desc) where status = 'open'.
  const since = new Date(now.getTime() - WINDOW_OF_SILENCE_MS).toISOString();
  const { data: alreadyNotified, error: errorOfSearch } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", entry.organizationId)
    .eq("kind", "message_send_stuck")
    .eq("status", "open")
    .gte("created_at", since)
    .limit(1);



  if (errorOfSearch) {
    logger.warn("[automation] não deu para checar aviso repetido — avisando assim mesmo", {
      organization_id: entry.organizationId,
      causa: errorOfSearch.message,
    });
  } else if (alreadyNotified !== null && alreadyNotified.length > 0) {
    return;
  }

  const { error } = await admin.from("agent_inbox_items").insert({
    organization_id: entry.organizationId,
    kind: "message_send_stuck",
    severity: "critical",
    title: "An automation couldn't reach the customer",
    body:
      `The automation "${entry.ruleName}" triggered and the message didn't arrive. ${entry.motivo} Nothing was resent automatically — resending without knowing the cause risks sending the same message twice.`,
    ref_kind: entry.conversationId ? "conversation" : null,
    ref_id: entry.conversationId ?? null,
  });
  if (error) {
    logger.error("[automation] aviso de envio falho não entrou na Central", {
      organization_id: entry.organizationId,
      error: error.message,
    });
  }
}
