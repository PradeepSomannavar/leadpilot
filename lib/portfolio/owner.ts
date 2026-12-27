
import type { SupabaseClient } from "@supabase/supabase-js";


export const PORTFOLIO_ROLES = ["agent", "manager", "admin"] as const;
export type PortfolioRole = (typeof PORTFOLIO_ROLES)[number];

export function roleCountsForPortfolio(role: string | null | undefined): boolean {
  return !!role && (PORTFOLIO_ROLES as readonly string[]).includes(role);
}

export interface ContactPortfolio {

  dono: string | null;

  qualificado: boolean;
}

export const NO_PORTFOLIO: ContactPortfolio = { dono: null, qualificado: false };


/**
 * Lê a carteira do contato. `admin` é service-role: o `organization_id` do
 * chamador é obrigatório nos dois `.eq` (RLS não segura nada aqui).
 */
export async function contactPortfolio(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null | undefined,
): Promise<ContactPortfolio> {
  if (!contactId) return NO_PORTFOLIO;
  const { data: contact } = await admin
    .from("contacts")
    .select("carteira_user_id")
    .eq("id", contactId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  const owner = (contact as { carteira_user_id?: string | null } | null)?.carteira_user_id ?? null;
  if (!owner) return NO_PORTFOLIO;
  return { dono: owner, qualificado: await qualifiedOwner(admin, organizationId, owner) };
}


export async function qualifiedOwner(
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
  return roleCountsForPortfolio(row?.role) && !!row?.accepted_at && !row?.revoked_at;
}
