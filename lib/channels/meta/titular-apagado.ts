import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhoneBR } from "../phone-variants";


type Admin = SupabaseClient;

export const MOTIVO_TITULAR_APAGADO = "titular_apagado_a_pedido";

export const MOTIVO_CONTATO_ANONIMIZADO = "contato_anonimizado";

export type ApagadosNoLote = ReadonlySet<string>;

export interface RespostaDoLote {
  apagados: ApagadosNoLote;
  erro?: string;
}

export function telefonesDoLote(phones: readonly string[]): string[] {
  const canon = phones
    .map((t) => canonicalPhoneBR(t))
    .filter((t) => t.trim().length > 0);
  return [...new Set(canon)];
}

export async function perguntarTitularesApagadosNoLote(
  admin: Admin,
  orgId: string,
  phonesLocal: readonly string[],
): Promise<RespostaDoLote> {
  const canon = telefonesDoLote(phonesLocal);
  if (canon.length === 0) return { apagados: new Set() };

  const { data, error } = await admin.rpc(
    "fn_titulares_apagados_a_pedido" as never,
    { p_org: orgId, p_telefones: canon } as never,
  );
  if (error) return { apagados: new Set(), erro: error.message };
  if (!Array.isArray(data)) return { apagados: new Set(), erro: "response without a list" };

  const deletedItems = data.filter((t): t is string => typeof t === "string").map((t) => canonicalPhoneBR(t));
  return { apagados: new Set(deletedItems) };
}
