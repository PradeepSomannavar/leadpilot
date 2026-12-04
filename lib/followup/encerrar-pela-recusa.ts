
import type { SupabaseClient } from "@supabase/supabase-js";

import { campanhaDeProspeccaoDaConversa } from "@/lib/lgpd/sem-interesse";
import { logger } from "@/lib/logger";


export const EVENTO_DA_RECUSA = "cancelled_sem_interesse";


export const MOTIVO_DA_RECUSA = "sem_interesse";

/** Os mesmos status que o opt-out alcança (`reactivity.ts`). */
export const STATUS_QUE_A_RECUSA_ALCANCA = [
  "active",
  "waiting_reply",
  "paused_handoff",
  "dormente",
  "coletando",
  "paused_manual",
] as const;

export interface PedidoDeEncerramento {
  organizationId: string;
  contactId: string;

  conversationId?: string;
}

interface Enrollment {
  id: string;
  status: string;
  current_node_id: string | null;
  conversation_id: string | null;
}


export async function encerrarFollowupsDaProspeccao(
  admin: SupabaseClient,
  request: PedidoDeEncerramento,
): Promise<number> {
  try {
    const { data, error } = await admin
      .from("followup_enrollments")
      .select("id, status, current_node_id, conversation_id")
      .eq("organization_id", request.organizationId)
      .eq("contact_id", request.contactId)
      .in("status", [...STATUS_QUE_A_RECUSA_ALCANCA]);
    if (error) throw new Error(error.message);
    const live = ((data ?? []) as Enrollment[]).filter((i) => i.conversation_id);
    if (live.length === 0) return 0;

    const fromProspecting = new Set<string>();
    if (request.conversationId) fromProspecting.add(request.conversationId);
    const aCheck = [...new Set(live.map((i) => i.conversation_id as string))].filter(
      (id) => !fromProspecting.has(id),
    );
    if (aCheck.length > 0) {
      const { data: conversations, error: errConversations } = await admin
        .from("conversations")
        .select("id, metadata")
        .eq("organization_id", request.organizationId)
        .in("id", aCheck);
      if (errConversations) throw new Error(errConversations.message);
      for (const c of (conversations ?? []) as Array<{ id: string; metadata: unknown }>) {
        if (campanhaDeProspeccaoDaConversa(c.metadata)) fromProspecting.add(c.id);
      }
    }

    let closed = 0;
    const now = new Date().toISOString();
    for (const enrollment of live) {
      if (!fromProspecting.has(enrollment.conversation_id as string)) continue;

      const { data: changed, error: errUpdate } = await admin
        .from("followup_enrollments")
        .update({
          status: "cancelled",
          outcome: "opted_out",
          cancel_reason: MOTIVO_DA_RECUSA,
          next_eval_at: null,
          claimed_until: null,
          completed_at: now,
          updated_at: now,
        })
        .eq("organization_id", request.organizationId)
        .eq("id", enrollment.id)
        .in("status", [...STATUS_QUE_A_RECUSA_ALCANCA])
        // Sem o `select`, um UPDATE que não casa nada responde sem erro e contaria
        // um encerramento que não houve.
        .select("id");
      if (errUpdate) throw new Error(errUpdate.message);
      if ((changed ?? []).length === 0) continue;
      closed += 1;

      const { error: errEvent } = await admin.from("followup_enrollment_events").insert({
        organization_id: request.organizationId,
        enrollment_id: enrollment.id,
        node_id: enrollment.current_node_id,
        event_type: EVENTO_DA_RECUSA,
        payload: { reason: MOTIVO_DA_RECUSA, previous_status: enrollment.status },
        idempotency_key: `sem-interesse:${enrollment.id}`,
      });
      if (errEvent) {
        // 23505 é a chave de idempotência: o evento desta inscrição já existe.
        if (errEvent.code !== "23505")
          logger.warn("sem-interesse: inscrição encerrada sem a linha da timeline", {
            organization_id: request.organizationId,
            enrollment_id: enrollment.id,
            detail: errEvent.message.slice(0, 160),
          });
      }
    }
    return closed;
  } catch (err) {
    logger.error("sem-interesse: follow-up da prospecção NAO encerrado — a retomada pode sair", {
      organization_id: request.organizationId,
      contact_id: request.contactId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return 0;
  }
}
