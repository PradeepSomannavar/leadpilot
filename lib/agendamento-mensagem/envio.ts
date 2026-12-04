import type { SupabaseClient } from "@supabase/supabase-js";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { beginServiceAtOrigin } from "@/lib/atendimento/origem";
import { roleAtLeast } from "@/lib/auth/types";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import type { SendMessageInput } from "@/lib/schemas";

export interface ScheduledMessageToSend {
  id: string;
  organization_id: string;
  contact_id: string;
  channel_session_id: string;
  created_by_user_id: string | null;
  body: string;
}

export type SendOutcome =
  | { desfecho: "encaminhada"; message_id: string }
  | { desfecho: "falhou"; motivo: string }
  | { desfecho: "org_parada" };

export async function isSessionConnected(admin: SupabaseClient, organizationId: string, sessionId: string): Promise<boolean> {
  const { data } = await admin
    .from("channel_sessions")
    .select("status")
    .eq("id", sessionId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  return data?.status === "WORKING";
}

export async function doesAuthorStillHaveAccess(admin: SupabaseClient, appointmentError: ScheduledMessageToSend): Promise<boolean> {
  if (!appointmentError.created_by_user_id) return false;
  const { data, error } = await admin
    .from("user_organizations")
    .select("role")
    .eq("organization_id", appointmentError.organization_id)
    .eq("user_id", appointmentError.created_by_user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw new Error(`leitura_do_vinculo_falhou: ${error.message}`);
  return roleAtLeast(data?.role, "agent");
}

export async function dispatchScheduledMessage(admin: SupabaseClient, appointmentError: ScheduledMessageToSend): Promise<SendOutcome> {
  try {
    const boundary = await beginServiceAtOrigin(admin, appointmentError.organization_id, appointmentError.contact_id, appointmentError.channel_session_id);
    const key = `scheduled:${appointmentError.id}`;
    const ctx: HandlerCtx = {
      organization_id: appointmentError.organization_id,
      serviceBoundary: boundary,
      actor: { type: "webhook_source", id: `scheduled:${appointmentError.id}` },
      internalMessageId: appointmentError.id,
      requestId: key,
    };
    const input: SendMessageInput = {
      conversation_id: boundary.conversation_id,
      type: "text",
      body: appointmentError.body,
      metadata: { source: "scheduled_message", scheduled_message_id: appointmentError.id, idempotency_key: key },
    };
    const message = await sendMessageHandler(admin, ctx, input);
    if (message.status === "failed") return { desfecho: "falhou", motivo: "envio_recusado" };
    return { desfecho: "encaminhada", message_id: message.id };
  } catch (err) {
    if (err instanceof OrgNaoOperanteError) return { desfecho: "org_parada" };
    return { desfecho: "falhou", motivo: err instanceof ApiError ? err.code : "erro_no_envio" };
  }
}
