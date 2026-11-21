/**
 * LISTA DOS AGENDAMENTOS DE TODAS AS CONVERSAS QUE A SESSÃO ENXERGA (segunda
 * parte da #3118, escopo do "Exibir todos").
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Teto explícito da página: o PostgREST corta em 1000, e a tela não pede mais que isso. */
export const LIMITE_PADRAO = 20;
export const LIMITE_MAXIMO = 50;

/**
 * O contato vem junto porque a lista cruza conversas: sem o nome, duas linhas
 * para "11:00" não dizem de quem são. O embed segue a FK `contact_id`.
 */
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

type Parametros = { get: (nome: string) => string | null };

/** Só dígitos: `-7`, `1e3` e lixo não viram número por acidente. */
function inteiroPositivo(bruto: string | null): number | null {
  if (bruto === null) return null;
  const limpo = bruto.trim();
  if (!/^\d+$/.test(limpo)) return null;
  return Number(limpo);
}

/**
 * `limit`/`offset` da query string, com os limites aplicados no servidor: o teto
 * não depende de a tela pedir direito.
 */
export function paginaDaConsulta(parametros: Parametros): { limite: number; deslocamento: number } {
  const limite = inteiroPositivo(parametros.get("limit"));
  const deslocamento = inteiroPositivo(parametros.get("offset"));
  return {
    limite: limite !== null && limite > 0 ? Math.min(limite, LIMITE_MAXIMO) : LIMITE_PADRAO,
    deslocamento: deslocamento ?? 0,
  };
}

/** Tem mais linha depois desta página? `total` nulo (sem contagem) cai na página cheia. */
export function temMaisPagina(deslocamento: number, nestaPagina: number, total: number | null, limite: number): boolean {
  if (total === null) return nestaPagina >= limite;
  return deslocamento + nestaPagina < total;
}

export async function listarAgendamentosVisiveis(
  sessao: SupabaseClient,
  opcoes: { organizationId: string; limite: number; deslocamento: number },
): Promise<{ linhas: AgendamentoDaLista[]; total: number | null; erro: string | null }> {
  // `.order("scheduled_at")` DESCENDENTE, como na lista da conversa: o mais
  // recente/futuro primeiro.
  const { data, error, count } = await sessao
    .from("mensagens_agendadas")
    .select(COLUNAS_DA_LISTA, { count: "exact" })
    .eq("organization_id", opcoes.organizationId)
    .order("scheduled_at", { ascending: false })
    .order("id", { ascending: false })
    .range(opcoes.deslocamento, opcoes.deslocamento + opcoes.limite - 1);
  if (error) return { linhas: [], total: null, erro: error.message };
  return { linhas: (data ?? []) as unknown as AgendamentoDaLista[], total: count ?? null, erro: null };
}
