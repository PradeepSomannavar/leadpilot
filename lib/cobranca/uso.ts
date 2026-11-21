/** O uso de uma empresa contra os limites de um plano (spec da cobrança §5, D-4). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { PROVIDER_EM_QUE_O_NUMERO_E_A_CONEXAO } from "@/lib/channels/capabilities";

export interface UsoDaOrganizacao {
  assentos: number;
  canais: number;
}
export interface LimitesDoPlano {
  max_assentos: number | null;
  max_canais: number | null;
}
export type Excedente = Partial<Record<"assentos" | "canais", number>>;

/** Quanto o uso passa do plano; só as chaves com excesso. Vazio = cabe. `null` no plano = sem limite. */
export function excedenteDoPlano(uso: UsoDaOrganizacao, plano: LimitesDoPlano): Excedente {
  const excedente: Excedente = {};
  if (plano.max_assentos !== null && uso.assentos > plano.max_assentos) excedente.assentos = uso.assentos - plano.max_assentos;
  if (plano.max_canais !== null && uso.canais > plano.max_canais) excedente.canais = uso.canais - plano.max_canais;
  return excedente;
}

/** `null` = uma das leituras falhou. */
export async function lerUsoDaOrganizacao(db: SupabaseClient, orgId: string): Promise<UsoDaOrganizacao | null> {
  const [membros, canais] = await Promise.all([
    db
      .from("user_organizations")
      .select("user_id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("revoked_at", null)
      .eq("provisional_until_handover", false),
    db
      .from("channel_sessions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .neq("provider", "wacalls")
      // #3416: a linha morta SEM número não é número nenhum. `.or` e não dois
      // filtros em sequência: o PostgREST encadeia com AND, e "tem número E não
      // está morta" zeraria a contagem de TODO canal pareado.
      .or(`provider.neq.${PROVIDER_EM_QUE_O_NUMERO_E_A_CONEXAO},phone_number.not.is.null,status.not.in.(FAILED,STOPPED)`),
  ]);
  if (membros.error || canais.error) return null;
  return { assentos: membros.count ?? 0, canais: canais.count ?? 0 };
}
