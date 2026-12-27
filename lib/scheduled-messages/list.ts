import type { SupabaseClient } from "@supabase/supabase-js";

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;

export const LIST_COLUMNS =
  "id, conversation_id, contact_id, title, body, scheduled_at, status, se_desconectado:when_disconnected, motivo:reason, created_at, mensagem:messages(status), contato:contacts(name, phone_number)";

export interface ListedScheduledMessage {
  id: string;
  conversation_id: string;
  contact_id: string;
  title: string | null;
  body: string;
  scheduled_at: string;
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  se_desconectado: "esperar" | "cancelar";
  motivo: string | null;
  created_at: string;
  mensagem: { status: string } | null;
  contato: { name: string | null; phone_number: string | null } | null;
}

type Parameters = { get: (name: string) => string | null };

function positiveInteger(raw: string | null): number | null {
  if (raw === null) return null;
  const clean = raw.trim();
  if (!/^\d+$/.test(clean)) return null;
  return Number(clean);
}

export function queryPage(parameters: Parameters): { limite: number; deslocamento: number } {
  const limit = positiveInteger(parameters.get("limit"));
  const offset = positiveInteger(parameters.get("offset"));
  return {
    limite: limit !== null && limit > 0 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT,
    deslocamento: offset ?? 0,
  };
}

export function hasMorePages(offset: number, thisPage: number, total: number | null, limit: number): boolean {
  if (total === null) return thisPage >= limit;
  return offset + thisPage < total;
}

export async function listVisibleScheduledMessages(
  session: SupabaseClient,
  options: { organizationId: string; limite: number; deslocamento: number },
): Promise<{ linhas: ListedScheduledMessage[]; total: number | null; erro: string | null }> {
  const { data, error, count } = await session
    .from("scheduled_messages")
    .select(LIST_COLUMNS, { count: "exact" })
    .eq("organization_id", options.organizationId)
    .order("scheduled_at", { ascending: false })
    .order("id", { ascending: false })
    .range(options.deslocamento, options.deslocamento + options.limite - 1);
  if (error) return { linhas: [], total: null, erro: error.message };
  const statusMap: Record<string, ListedScheduledMessage["status"]> = {
    scheduled: "agendada",
    forwarded: "encaminhada",
    failed: "falhou",
    cancelled: "cancelada",
  };
  const discMap: Record<string, ListedScheduledMessage["se_desconectado"]> = {
    wait: "esperar",
    cancel: "cancelar",
  };
  const mapped = ((data ?? []) as unknown as ListedScheduledMessage[]).map((r) => ({
    ...r,
    status: statusMap[r.status] ?? r.status,
    se_desconectado: discMap[r.se_desconectado] ?? r.se_desconectado,
  }));
  return { linhas: mapped, total: count ?? null, erro: null };
}
