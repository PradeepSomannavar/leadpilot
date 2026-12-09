/** GET /api/v1/attendants/availability — organization-wide customer service roster. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { isPresent } from "@/lib/customer-service/presenca";
import { isServiceRoleConfigured } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { loadCustomerServiceRoster } from "@/lib/escalation/atendentes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SELECT_COLS =
  "user_id, is_available, capacity, schedule, updated_at, last_heartbeat_at";

interface AvailabilityRow {
  user_id: string;
  is_available: boolean;
  capacity: number;
  schedule: unknown;
  updated_at: string | null;
  last_heartbeat_at: string | null;
}

/**
 * user_id → the person's SECTORS (migration 9062: N sectors per attendant).
 * Organization is filtered manually: the admin client bypasses RLS.
 */
async function sectorsByAttendant(
  client: Pick<SupabaseClient, "from">,
  organizationId: string,
): Promise<Map<string, string[]>> {
  const { data, error } = await client
    .from("attendant_sector_members")
    .select("user_id, sector_id")
    .eq("organization_id", organizationId);
  if (error) throw new Error(error.message);
  const byUser = new Map<string, string[]>();
  for (const m of (data ?? []) as Array<{ user_id: string; sector_id: string }>) {
    const userSectors = byUser.get(m.user_id) ?? [];
    userSectors.push(m.sector_id);
    byUser.set(m.user_id, userSectors);
  }
  return byUser;
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const now = new Date();

  const authz = await requireRole("agent", { requestId, resource: "attendant_availability" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  // Without a service role: return only availability rows (organization-wide via RLS
  // through the table's own RLS), without the full roster or names.
  if (!isServiceRoleConfigured()) {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("attendant_availability")
      .select(SELECT_COLS)
      .eq("organization_id", activeOrg.orgId);
    if (error) return fail("internal_error", error.message, 500, { requestId });
    const rows = (data ?? []) as AvailabilityRow[];
    let sectorsByUser: Map<string, string[]>;
    try {
      sectorsByUser = await sectorsByAttendant(supabase, activeOrg.orgId);
    } catch (err) {
      return fail("internal_error", err instanceof Error ? err.message : "setores", 500, { requestId });
    }
    return ok(
      rows.map((r) => ({
        ...r,
        role: null,
        name: null,
        email: null,
        current_load: 0,
        sector_ids: sectorsByUser.get(r.user_id) ?? [],
        // Compatibility (maintainer review, 10/31): `sector_id` continues to be returned
        // as the first sector, so existing readers of this field do not lose data.
        sector_id: (sectorsByUser.get(r.user_id) ?? [])[0] ?? null,
        // PRESENCE is derived here, not in the client: the signal timeout lives in
        // `lib/customer-service/presenca.ts`, and a screen recalculating it …
        present: isPresent(r.last_heartbeat_at, now),
      })),
      { requestId },
    );
  }

  const admin = createAdminClient();

  // The roster + load live in lib/escalation/atendentes.ts because agent capacity
  // ("who can take this now?") reads exactly the same information.
  let roster;
  let sectorsByUser: Map<string, string[]>;
  try {
    [roster, sectorsByUser] = await Promise.all([
      loadCustomerServiceRoster(admin, activeOrg.orgId, now),
      sectorsByAttendant(admin, activeOrg.orgId),
    ]);
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : "roster", 500, {
      requestId,
    });
  }
  if (roster.length === 0) return ok([], { requestId });

  // Attendant name/email (same pattern as /api/v1/metrics/attendants). Kept
  // IN THE ROUTE, not in the shared function:
  const names = new Map<string, { name: string | null; email: string | null }>();
  await Promise.all(
    roster.map(async ({ userId }) => {
      const { data: userRes } = await admin.auth.admin.getUserById(userId);
      const u = userRes?.user;
      names.set(userId, {
        name: (u?.user_metadata?.full_name as string | undefined) ?? null,
        email: u?.email ?? null,
      });
    }),
  );

  const rows = roster.map((m) => ({
    user_id: m.userId,
    role: m.papel,
    name: names.get(m.userId)?.name ?? null,
    email: names.get(m.userId)?.email ?? null,
    is_available: m.disponivel,
    capacity: m.capacidade,
    schedule: m.agenda,
    updated_at: m.atualizadoEm,
    current_load: m.cargaAtual,
    sector_ids: sectorsByUser.get(m.userId) ?? [],
    sector_id: (sectorsByUser.get(m.userId) ?? [])[0] ?? null,
    // Presence: "has a recent signal" — never "is on shift". Both fields
    // deliberately travel together, so the screen can communicate both without …
    last_heartbeat_at: m.ultimoSinalEm,
    present: m.presente,
  }));

  return ok(rows, { requestId });
}
