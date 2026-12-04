
import type { SupabaseClient } from "@supabase/supabase-js";


export const PAPEIS_DE_CARTEIRA = ["agent", "manager", "admin"] as const;
export type PapelDeCarteira = (typeof PAPEIS_DE_CARTEIRA)[number];

export function papelContaDeCarteira(role: string | null | undefined): boolean {
  return !!role && (PAPEIS_DE_CARTEIRA as readonly string[]).includes(role);
}

export interface CarteiraDoContato {

  dono: string | null;

  qualificado: boolean;
}

export const SEM_CARTEIRA: CarteiraDoContato = { dono: null, qualificado: false };


/**
 * Lê a carteira do contato. `admin` é service-role: o `organization_id` do
 * chamador é obrigatório nos dois `.eq` (RLS não segura nada aqui).
 */
export async function carteiraDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null | undefined,
): Promise<CarteiraDoContato> {
  if (!contactId) return SEM_CARTEIRA;
  const { data: contact } = await admin
    .from("contacts")
    .select("carteira_user_id")
    .eq("id", contactId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const owner = (contact as { carteira_user_id?: string | null } | null)?.carteira_user_id ?? null;
  if (!owner) return SEM_CARTEIRA;
  return { dono: owner, qualificado: await donoQualificado(admin, organizationId, owner) };
}


export async function donoQualificado(
  admin: SupabaseClient,
  organizationId: string,
  owner: string,
): Promise<boolean> {
  const { data: link } = await admin
    .from("user_organizations")
    .select("role, accepted_at, revoked_at")
    .eq("user_id", owner)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const row = link as { role?: string | null; accepted_at?: string | null; revoked_at?: string | null } | null;
  return papelContaDeCarteira(row?.role) && !!row?.accepted_at && !row?.revoked_at;
}
