
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK, type ActiveOrg, type AuthUser, type Role } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";


export const MIN_OMBUDSMAN_ROLE: Role = "admin";


export type OmbudsmanRejection = "unauthenticated" | "forbidden_tenant" | "forbidden_role" | "not_found";

export type OmbudsmanAccess =
  | { ok: true; user: AuthUser; org: ActiveOrg }
  | { ok: false; error: OmbudsmanRejection };

export async function ombudsmanAccess(): Promise<OmbudsmanAccess> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };


  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };

  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (ROLE_RANK[org.role] < ROLE_RANK[MIN_OMBUDSMAN_ROLE]) {
    return { ok: false, error: "forbidden_role" };
  }
  if (!(await isModuleEnabled(createAdminClient(), "ouvidoria"))) return { ok: false, error: "not_found" };

  return { ok: true, user, org };
}
