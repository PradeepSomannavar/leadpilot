import type { SupabaseClient } from "@supabase/supabase-js";

export const LIMITE_PADRAO = 20;
export const LIMITE_MAXIMO = 50;

export const COLUNAS_DA_LISTA =
  "id, conversation_id, contact_id, title, body, scheduled_at, status, se_desconectado, motivo, created_at, mensagem:messages(status), contato:contacts(name, phone_number)";

export interface AgendamentoDaLista {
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

export function paginaDaConsulta(parameters: Parameters): { limite: number; deslocamento: number } {
  const limit = positiveInteger(parameters.get("limit"));
  const offset = positiveInteger(parameters.get("offset"));
  return {
    limite: limit !== null && limit > 0 ? Math.min(limit, LIMITE_MAXIMO) : LIMITE_PADRAO,
    deslocamento: offset ?? 0,
  };
}

export function temMaisPagina(offset: number, thisPage: number, total: number | null, limit: number): boolean {
  if (total === null) return thisPage >= limit;
  return offset + thisPage < total;
}

export async function listarAgendamentosVisiveis(
  session: SupabaseClient,
  options: { organizationId: string; limite: number; deslocamento: number },
): Promise<{ linhas: AgendamentoDaLista[]; total: number | null; erro: string | null }> {
  const { data, error, count } = await session
    .from("mensagens_agendadas")
    .select(COLUNAS_DA_LISTA, { count: "exact" })
    .eq("organization_id", options.organizationId)
    .order("scheduled_at", { ascending: false })
    .order("id", { ascending: false })
    .range(options.deslocamento, options.deslocamento + options.limite - 1);
  if (error) return { linhas: [], total: null, erro: error.message };
  return { linhas: (data ?? []) as unknown as AgendamentoDaLista[], total: count ?? null, erro: null };
}
