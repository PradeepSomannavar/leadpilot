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

export function excedenteDoPlano(usage: UsoDaOrganizacao, plan: LimitesDoPlano): Excedente {
  const excess: Excedente = {};
  if (plan.max_assentos !== null && usage.assentos > plan.max_assentos) excess.assentos = usage.assentos - plan.max_assentos;
  if (plan.max_canais !== null && usage.canais > plan.max_canais) excess.canais = usage.canais - plan.max_canais;
  return excess;
}

export async function lerUsoDaOrganizacao(db: SupabaseClient, orgId: string): Promise<UsoDaOrganizacao | null> {
  const [members, channels] = await Promise.all([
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
      .or(`provider.neq.${PROVIDER_EM_QUE_O_NUMERO_E_A_CONEXAO},phone_number.not.is.null,status.not.in.(FAILED,STOPPED)`),
  ]);
  if (members.error || channels.error) return null;
  return { assentos: members.count ?? 0, canais: channels.count ?? 0 };
}
