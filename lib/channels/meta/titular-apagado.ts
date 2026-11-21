import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhoneBR } from "../phone-variants";

/**
 * "Este número foi apagado a pedido?" — para o LOTE que a agenda do app entrega
 * de uma vez (`smb_app_state_sync` → `state_sync[]`, vários contatos).
 */

type Admin = SupabaseClient;

/** Motivo do `ignored` — o mesmo texto que o importador de histórico usa. */
export const MOTIVO_TITULAR_APAGADO = "titular_apagado_a_pedido";

/**
 * Motivo do `ignored` da ficha que JÁ está anonimizada. Não é redundante com o
 * de cima:
 */
export const MOTIVO_CONTATO_ANONIMIZADO = "contato_anonimizado";

/** Telefones canônicos do lote que foram apagados a pedido. */
export type ApagadosNoLote = ReadonlySet<string>;

export interface RespostaDoLote {
  apagados: ApagadosNoLote;
  /**
   * Preenchido quando a pergunta NÃO foi respondida (função ausente, erro de
   * rede, resposta fora do contrato).
   */
  erro?: string;
}

/** Canônicos, sem repetição e sem vazio: o lote vira uma consulta só. */
export function telefonesDoLote(telefones: readonly string[]): string[] {
  const canon = telefones
    .map((t) => canonicalPhoneBR(t))
    .filter((t) => t.trim().length > 0);
  return [...new Set(canon)];
}

export async function perguntarTitularesApagadosNoLote(
  admin: Admin,
  orgId: string,
  telefones: readonly string[],
): Promise<RespostaDoLote> {
  const canon = telefonesDoLote(telefones);
  // Lote sem telefone não pergunta nada: zero consulta, não uma consulta vazia.
  if (canon.length === 0) return { apagados: new Set() };

  const { data, error } = await admin.rpc(
    "fn_titulares_apagados_a_pedido" as never,
    { p_org: orgId, p_telefones: canon } as never,
  );
  if (error) return { apagados: new Set(), erro: error.message };
  // Resposta que não é lista não é "ninguém apagado": é a pergunta sem resposta,
  // e tratar como "ninguém" recriaria justamente quem pediu para sair.
  if (!Array.isArray(data)) return { apagados: new Set(), erro: "response without a list" };

  const apagados = data.filter((t): t is string => typeof t === "string").map((t) => canonicalPhoneBR(t));
  return { apagados: new Set(apagados) };
}
