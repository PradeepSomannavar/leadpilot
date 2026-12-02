
import type { SupabaseClient } from "@supabase/supabase-js";

import { estaPresente } from "@/lib/atendimento/presenca";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { isAttendantEligible, OPEN_LOAD_STATUSES } from "@/lib/routing/eligibility";
import { availabilityScheduleSchema } from "@/lib/schemas/routing";

const COLUMNS_AVAILABILITY =
  "user_id, is_available, capacity, schedule, updated_at, last_heartbeat_at";

export interface AtendenteDoRoster {
  userId: string;
  papel: Role;
  disponivel: boolean;

  capacidade: number | null;
  agenda: unknown;
  atualizadoEm: string | null;

  cargaAtual: number;

  ultimoSinalEm: string | null;

  presente: boolean;
}


export async function carregarRosterDeAtendimento(
  admin: SupabaseClient,
  organizationId: string,
  nowLocal: Date,
): Promise<AtendenteDoRoster[]> {
  const { data: members, error: mErr } = await admin
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .is("revoked_at", null);
  if (mErr) throw new Error(mErr.message);


  const attendants = ((members ?? []) as Array<{ user_id: string; role: Role }>).filter(
    (m) => ROLE_RANK[m.role] >= ROLE_RANK.agent,
  );
  const userIds = attendants.map((m) => m.user_id);
  if (userIds.length === 0) return [];

  const { data: availData, error: aErr } = await admin
    .from("attendant_availability")
    .select(COLUMNS_AVAILABILITY)
    .eq("organization_id", organizationId)
    .in("user_id", userIds);
  if (aErr) throw new Error(aErr.message);
  type AvailabilityRow = {
    user_id: string;
    is_available: boolean;
    capacity: number;
    schedule: unknown;
    updated_at: string | null;
    last_heartbeat_at: string | null;
  };
  const byUser = new Map(
    ((availData ?? []) as AvailabilityRow[]).map((a) => [a.user_id, a] as const),
  );

  const { data: openConvs, error: loadErr } = await admin
    .from("conversations")
    .select("assigned_to_user_id")
    .eq("organization_id", organizationId)
    .in("assigned_to_user_id", userIds)
    .in("status", OPEN_LOAD_STATUSES as unknown as string[]);
  if (loadErr) throw new Error(loadErr.message);
  const loadByUser = new Map<string, number>();
  for (const c of (openConvs ?? []) as Array<{ assigned_to_user_id: string | null }>) {
    if (c.assigned_to_user_id) {
      loadByUser.set(
        c.assigned_to_user_id,
        (loadByUser.get(c.assigned_to_user_id) ?? 0) + 1,
      );
    }
  }

  return attendants.map((m) => {
    const a = byUser.get(m.user_id);
    return {
      userId: m.user_id,
      papel: m.role,
      disponivel: a?.is_available ?? false,
      capacidade: a?.capacity ?? null,
      agenda: a?.schedule ?? { timezone: "America/Sao_Paulo", windows: [] },
      atualizadoEm: a?.updated_at ?? null,
      cargaAtual: loadByUser.get(m.user_id) ?? 0,


      ultimoSinalEm: a?.last_heartbeat_at ?? null,
      presente: estaPresente(a?.last_heartbeat_at ?? null, nowLocal),
    };
  });
}


export function podeAssumirAgora(attendant: AtendenteDoRoster, now: Date): boolean {
  if (attendant.capacidade === null) return false;
  return isAttendantEligible(
    {
      isAvailable: attendant.disponivel,
      capacity: attendant.capacidade,
      currentLoad: attendant.cargaAtual,
      schedule: availabilityScheduleSchema.parse(attendant.agenda ?? {}),
    },
    now,
  );
}
