/** GET /api/v1/attendants/availability — roster de atendimento da org (org-wide). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { estaPresente } from "@/lib/atendimento/presenca";
import { isServiceRoleConfigured } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { carregarRosterDeAtendimento } from "@/lib/escalacao/atendentes";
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
 * user_id → FILAS da pessoa (migration 9062: N setores por atendente).
 * Org filtrada à mão: o admin client ignora RLS.
 */
async function setoresPorAtendente(
  client: Pick<SupabaseClient, "from">,
  organizationId: string,
): Promise<Map<string, string[]>> {
  const { data, error } = await client
    .from("attendant_sector_members")
    .select("user_id, sector_id")
    .eq("organization_id", organizationId);
  if (error) throw new Error(error.message);
  const porUsuario = new Map<string, string[]>();
  for (const m of (data ?? []) as Array<{ user_id: string; sector_id: string }>) {
    const lista = porUsuario.get(m.user_id) ?? [];
    lista.push(m.sector_id);
    porUsuario.set(m.user_id, lista);
  }
  return porUsuario;
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const agora = new Date();

  const authz = await requireRole("agent", { requestId, resource: "attendant_availability" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  // Dev sem service role: devolve só as linhas de availability (org-wide via RLS
  // própria da tabela), sem roster completo nem nomes.
  if (!isServiceRoleConfigured()) {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("attendant_availability")
      .select(SELECT_COLS)
      .eq("organization_id", activeOrg.orgId);
    if (error) return fail("internal_error", error.message, 500, { requestId });
    const rows = (data ?? []) as AvailabilityRow[];
    let setores: Map<string, string[]>;
    try {
      setores = await setoresPorAtendente(supabase, activeOrg.orgId);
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
        sector_ids: setores.get(r.user_id) ?? [],
        // Compat (revisão do mantenedor, 31/10): `sector_id` continua saindo
        // com o primeiro setor, para quem já lê este campo não perder dado.
        sector_id: (setores.get(r.user_id) ?? [])[0] ?? null,
        // Presença DERIVADA aqui, e não no cliente: o prazo do sinal mora em
        // `lib/atendimento/presenca.ts`, e uma tela que recalculasse a conta …
        present: estaPresente(r.last_heartbeat_at, agora),
      })),
      { requestId },
    );
  }

  const admin = createAdminClient();

  // O roster + a carga vivem em lib/escalacao/atendentes.ts porque a capacidade
  // do agente ("quem pode assumir agora?") lê exatamente a mesma coisa.
  let roster;
  let setores: Map<string, string[]>;
  try {
    [roster, setores] = await Promise.all([
      carregarRosterDeAtendimento(admin, activeOrg.orgId, agora),
      setoresPorAtendente(admin, activeOrg.orgId),
    ]);
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : "roster", 500, {
      requestId,
    });
  }
  if (roster.length === 0) return ok([], { requestId });

  // Nome/email por atendente (mesmo padrão de /api/v1/metrics/attendants). Fica
  // NA ROTA, não na função compartilhada:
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
    sector_ids: setores.get(m.userId) ?? [],
    sector_id: (setores.get(m.userId) ?? [])[0] ?? null,
    // Presença: "tem sinal recente" — nunca "está de plantão". Os dois campos
    // andam juntos de propósito, para a tela poder dizer as duas coisas sem …
    last_heartbeat_at: m.ultimoSinalEm,
    present: m.presente,
  }));

  return ok(rows, { requestId });
}
