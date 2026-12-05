
import type { SupabaseClient } from "@supabase/supabase-js";

import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Lead } from "@/lib/types/leads";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";


export function readableName(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length === 0) return null;
  if (name.includes("@")) return null;
  return name;
}


async function teamMember(
  admin: SupabaseClient,
  organizationId: string,
  ids: string[],
): Promise<Map<string, boolean> | null> {
  // `organization_id` filtrado À MÃO: o admin bypassa a RLS.
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id, revoked_at")
    .eq("organization_id", organizationId)
    .in("user_id", ids);
  if (error) {
    logger.warn("[nome-do-dono] vínculos não lidos: o card não marca quem saiu", {
      organizationId,
      erro: error.message,
    });
    return null;
  }
  const activeItems = new Map<string, boolean>(ids.map((id) => [id, false]));
  for (const v of (data ?? []) as Array<{ user_id: string; revoked_at: string | null }>) {
    if (v.revoked_at === null) activeItems.set(String(v.user_id), true);
  }
  return activeItems;
}


export async function withOwnerUserNames(organizationId: string, leads: Lead[]): Promise<Lead[]> {
  const owners = [
    ...new Set(
      leads
        .map((l) => l.owner_user_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (owners.length === 0) return leads;

  if (!isServiceRoleConfigured()) {
    logger.info("[nome-do-dono] sem service role: o card não recebe o nome do responsável", {
      donos: owners.length,
    });
    return leads;
  }

  try {
    const admin = createAdminClient();
    const [names, inTeam] = await Promise.all([
      nomesDosAtendentesCom(admin, organizationId, owners),
      teamMember(admin, organizationId, owners),
    ]);
    return leads.map((lead) => {
      if (!lead.owner_user_id) return lead;
      const withName: Lead = {
        ...lead,

        owner_user_name: readableName(names.get(lead.owner_user_id)),
      };
      if (inTeam?.get(lead.owner_user_id) === false) withName.owner_user_removed = true;
      return withName;
    });
  } catch (err) {
    logger.warn("[nome-do-dono] nomes não lidos: o card cai no rótulo anterior", {
      organizationId,
      erro: err instanceof Error ? err.message : String(err),
    });
    return leads;
  }
}
