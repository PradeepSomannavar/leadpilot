import type { SupabaseClient } from "@supabase/supabase-js";

const RINGING = ["starting", "ringing"] as const;

export const END_REASON_RECUSADA = "declined";

export type ResultadoDaRecusa = "recusada" | "ja_encerrada" | "ja_atendida" | "nao_encontrada";

export async function recusarChamadaSip(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
  voiceCallId: string,
  now: Date,
): Promise<ResultadoDaRecusa> {
  const { data: rejectedItems, error } = await supabase
    .from("voice_calls")
    .update({ status: "ended", end_reason: END_REASON_RECUSADA, ended_at: now.toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", voiceCallId)
    .eq("provider", "sip")
    .eq("direction", "inbound")
    .in("status", [...RINGING])
    .select("id");
  if (error) throw new Error(`recusa_falhou: ${error.message}`);
  if ((rejectedItems ?? []).length > 0) return "recusada";

  const { data: row, error: readErr } = await supabase
    .from("voice_calls")
    .select("status")
    .eq("organization_id", organizationId)
    .eq("id", voiceCallId)
    .eq("provider", "sip")
    .eq("direction", "inbound")
    .maybeSingle();
  if (readErr) throw new Error(`recusa_falhou: ${readErr.message}`);
  if (!row) return "nao_encontrada";
  return (row as { status: string }).status === "ended" ? "ja_encerrada" : "ja_atendida";
}
