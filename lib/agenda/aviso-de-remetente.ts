import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import type { MotivoSemRemetente } from "./remetente-do-lembrete";

export const REF_REMETENTE_LEMBRETE = "agenda_reminder_sender";
const explicacoes: Record<MotivoSemRemetente, string> = {
  remetente_ambiguo: "There's more than one channel available and the booking doesn't say which to use.",
  sem_canal: "There's no messaging channel available.",
  canal_indicado_indisponivel:
    "The indicated channel is disconnected, paused, archived or can't send messages.",
  conversa_do_compromisso_invalida:
    "The booking's conversation doesn't match this contact and organization, or has no channel.",
  // O próximo passo mora na mesma tela do canal: o modelo aprovado do tipo, que é
  // o único envio que o número aceita fora da janela (`lembrete-por-modelo.ts`).
  canal_fora_da_janela_24h:
    "The indicated channel can't send free text outside the service window, and the type has no approved template that works for the reminder.",
  falha_ao_ler_remetente:
    "Couldn't look up the booking's channel. The next round will try again.",
};

/** Um item por reserva, inclusive com dois crons concorrentes (índice parcial). */
export async function atualizarAvisoDeRemetente(
  admin: SupabaseClient,
  org: string,
  compromissoId: string,
  motivo: MotivoSemRemetente | null,
): Promise<void> {
  try {
    const filtro = () =>
      admin
        .from("agent_inbox_items")
        .select("id")
        .eq("organization_id", org)
        .eq("ref_kind", REF_REMETENTE_LEMBRETE)
        .eq("ref_id", compromissoId)
        .eq("status", "open");
    if (!motivo) {
      const { error } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("organization_id", org)
        .eq("ref_kind", REF_REMETENTE_LEMBRETE)
        .eq("ref_id", compromissoId)
        .eq("status", "open");
      if (error) throw error;
      return;
    }
    const { data, error: leitura } = await filtro().maybeSingle();
    if (leitura) throw leitura;
    const body = `${explicacoes[motivo]} The reminder wasn't sent or marked as sent. Check the booking in the Calendar and the channel in Settings → Appointment types. If it's fixed in time, the next round tries to send; overdue notifications aren't resent.`;
    const valores = { title: "Reminder waiting for the channel to be set", body };
    const { error } = data
      ? await admin
          .from("agent_inbox_items")
          .update(valores)
          .eq("id", data.id)
          .eq("organization_id", org)
          .eq("status", "open")
      : await admin.from("agent_inbox_items").insert({
          ...valores,
          organization_id: org,
          kind: "other",
          severity: "warn",
          ref_kind: REF_REMETENTE_LEMBRETE,
          ref_id: compromissoId,
          status: "open",
        });
    if (error && error.code !== "23505") throw error;
  } catch (error) {
    logger.error("[agenda-reminder] falha ao atualizar aviso de remetente", {
      organizationId: org,
      appointmentId: compromissoId,
      error: String(error),
    });
  }
}
