import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/attendants/sectors — the organization's customer service sectors (any member).
 * POST /api/v1/attendants/sectors — creates a sector (manager+).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { ifDepartmentsDisabled } from "@/lib/customer-service/setores-modulo";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast, type Role } from "@/lib/auth/types";
import { sectorCreateSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SELECT_COLS = "id, name, description, schedule, color, created_at, updated_at";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const disabledResponse = await ifDepartmentsDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const authz = await requireRole("viewer", { requestId, resource: "attendant_sectors" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  // The counter uses the SAME measure as the roster in the Customer Service tab
  // (`carregarRosterDeAtendimento`):
  const supabase = await createClient();
  const admin = createAdminClient();
  const [sectors, members, active] = await Promise.all([
    supabase.from("attendant_sectors").select(SELECT_COLS)
      .eq("organization_id", orgId).order("name", { ascending: true }),
    admin.from("attendant_sector_members").select("sector_id, user_id")
      .eq("organization_id", orgId),
    admin.from("user_organizations").select("user_id, role")
      .eq("organization_id", orgId).is("revoked_at", null),
  ]);
  if (sectors.error) return fail("internal_error", sectors.error.message, 500, { requestId });
  if (members.error) return fail("internal_error", members.error.message, 500, { requestId });
  if (active.error) return fail("internal_error", active.error.message, 500, { requestId });

  const activeUserIds = new Set(
    ((active.data ?? []) as Array<{ user_id: string; role: Role }>)
      .filter((a) => roleAtLeast(a.role, "agent"))
      .map((a) => a.user_id),
  );
  const countBySector = new Map<string, number>();
  // (9062) N sectors per attendant: IDs are returned alongside the count because the
  // queue-members screen needs to know WHO is already in the queue — previously, …
  for (const m of members.data ?? []) {
    if (!activeUserIds.has(m.user_id)) continue;
    countBySector.set(m.sector_id, (countBySector.get(m.sector_id) ?? 0) + 1);
  }

  // Without `member_user_ids`: `/attendants/availability` is what lists one person's
  // sectors, and the Team table consumes that endpoint.
  return ok(
    (sectors.data ?? []).map((s) => ({ ...s, member_count: countBySector.get(s.id) ?? 0 })),
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabledResponse = await ifDepartmentsDisabled(requestId);
  if (disabledResponse) return disabledResponse;
  const authz = await requireRole("manager", { requestId, resource: "attendant_sectors" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  let input;
  try {
    input = await validateRequest(sectorCreateSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("attendant_sectors")
    .insert({
      organization_id: authz.org.orgId,
      name: input.name,
      description: input.description,
      // Omitting the schedule on creation = `{}` in the database = 24/7 (column default).
      ...(input.schedule ? { schedule: input.schedule } : {}),
    })
    .select(SELECT_COLS)
    .single();

  if (error) {
    if (error.code === "23505") {
      return fail("sector_name_taken", t("A sector with this name already exists."), 409, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: "attendant.sector_created",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "attendant_sectors",
    resourceId: row.id,
    requestId,
    bypassedRls: true,
    metadata: { name: row.name },
  });

  return ok({ ...row, member_count: 0 }, { requestId, status: 201 });
}
