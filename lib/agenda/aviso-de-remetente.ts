import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import type { MotivoSemRemetente } from "./remetente-do-lembrete";

export const REF_REMETENTE_LEMBRETE = "agenda_reminder_sender";
const explanations: Record<MotivoSemRemetente, string> = {
  remetente_ambiguo: "There's more than one channel available and the booking doesn't say which to use.",
  sem_canal: "There's no messaging channel available.",
  canal_indicado_indisponivel:
    "The indicated channel is disconnected, paused, archived or can't send messages.",
  conversa_do_compromisso_invalida:
    "The booking's conversation doesn't match this contact and organization, or has no channel.",
  canal_fora_da_janela_24h:
    "The indicated channel can't send free text outside the service window, and the type has no approved template that works for the reminder.",
  falha_ao_ler_remetente:
    "Couldn't look up the booking's channel. The next round will try again.",
};

export async function atualizarAvisoDeRemetente(
  admin: SupabaseClient,
  org: string,
  appointmentId: string,
  reason: MotivoSemRemetente | null,
): Promise<void> {
  try {
    const filter = () =>
      admin
        .from("agent_inbox_items")
        .select("id")
        .eq("organization_id", org)
        .eq("ref_kind", REF_REMETENTE_LEMBRETE)
        .eq("ref_id", appointmentId)
        .eq("status", "open");
    if (!reason) {
      const { error } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("organization_id", org)
        .eq("ref_kind", REF_REMETENTE_LEMBRETE)
        .eq("ref_id", appointmentId)
        .eq("status", "open");
      if (error) throw error;
      return;
    }
    const { data, error: reading } = await filter().maybeSingle();
    if (reading) throw reading;
    const body = `${explanations[reason]} The reminder wasn't sent or marked as sent. Check the booking in the Calendar and the channel in Settings → Appointment types. If it's fixed in time, the next round tries to send; overdue notifications aren't resent.`;
    const values = { title: "Reminder waiting for the channel to be set", body };
    const { error } = data
      ? await admin
          .from("agent_inbox_items")
          .update(values)
          .eq("id", data.id)
          .eq("organization_id", org)
          .eq("status", "open")
      : await admin.from("agent_inbox_items").insert({
          ...values,
          organization_id: org,
          kind: "other",
          severity: "warn",
          ref_kind: REF_REMETENTE_LEMBRETE,
          ref_id: appointmentId,
          status: "open",
        });
    if (error && error.code !== "23505") throw error;
  } catch (error) {
    logger.error("[agenda-reminder] falha ao atualizar aviso de remetente", {
      organizationId: org,
      appointmentId: appointmentId,
      error: String(error),
    });
  }
}
