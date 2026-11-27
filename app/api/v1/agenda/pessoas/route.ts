/** GET /api/v1/agenda/pessoas — people with calendars, for the Calendar screen's people list. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isServiceRoleConfigured } from "@/lib/audit";
import { PAPEL_MINIMO_DA_LISTA } from "@/lib/agenda/lista-de-pessoas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { rotulosDosResponsaveisDaAgenda } from "@/lib/agenda/rotulos-dos-responsaveis";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export interface PessoaDaAgenda {
  user_id: string;
  role: string;
  full_name: string | null;
  display_label: string;
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole(PAPEL_MINIMO_DA_LISTA, {
    requestId,
    resource: "agenda",
  });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId; // trusted source (validated cookie)

  const client = isServiceRoleConfigured() ? createAdminClient() : await createClient();
  const { data: rows, error } = await client
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", orgId)
    // Revoked members have no calendar to show today: the Calendar people bar
    // lists active staff, and former members there would be confusing. (Unlike
    // `/api/v1/team`, where the revoked row REMAINS because that is where a
    // member can be reactivated.)
    .is("revoked_at", null)
    .order("created_at", { ascending: true });

  if (error) return fail("internal_error", error.message, 500, { requestId });

  const memberships = (rows ?? []) as Array<{ user_id: string; role: string }>;

  const identidades = await rotulosDosResponsaveisDaAgenda(
    memberships.map((m) => m.user_id),
    (sourceText) => traduzir(sourceText, authz.user.idioma),
  );
  const calendarPeople: PessoaDaAgenda[] = memberships.map((m) => ({
    ...m,
    full_name: identidades.get(m.user_id)!.full_name,
    display_label: identidades.get(m.user_id)!.display_label,
  }));
  return ok(calendarPeople, { requestId });
}
