/** POST /api/v1/attendants/presence — o EMISSOR do sinal de presença. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { PRESENCA_EXPIRA_SEGUNDOS } from "@/lib/atendimento/presenca";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** As duas colunas que esta rota tem permissão de olhar. */
const SELECT_COLS = "user_id, last_heartbeat_at";

export async function POST(_req: NextRequest): Promise<Response> {
  // Sessão de suporte (impersonação) não emite presença: a pessoa na frente da
  // tela não é o atendente, e marcá-lo como presente seria o suporte virando …
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "attendant_availability" });
  if (!authz.ok) return authz.response;
  const { user: authUser, org: activeOrg } = authz;

  const agora = new Date();
  const supabase = await createClient();

  // Ler ANTES para saber se esta é a primeira batida: o `upsert` do PostgREST
  // devolve a linha, e não diz se ela nasceu agora.
  const { data: linhaAnterior } = await supabase
    .from("attendant_availability")
    .select("user_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("user_id", authUser.id)
    .maybeSingle();
  const primeiraBatida = linhaAnterior === null;

  const { data, error } = await supabase
    .from("attendant_availability")
    .upsert(
      {
        organization_id: activeOrg.orgId,
        user_id: authUser.id,
        last_heartbeat_at: agora.toISOString(),
      },
      { onConflict: "organization_id,user_id" },
    )
    .select(SELECT_COLS)
    .single();

  if (error) return fail("internal_error", error.message, 500, { requestId });

  if (primeiraBatida) {
    void audit({
      action: "attendant.presence_started",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "attendant_availability",
      resourceId: authUser.id,
      requestId,
      metadata: { last_heartbeat_at: data.last_heartbeat_at },
    });
  }

  // A resposta diz o que foi carimbado e até quando vale — e nada sobre
  // disponibilidade:
  return ok(
    {
      user_id: data.user_id,
      last_heartbeat_at: data.last_heartbeat_at,
      present: true,
      presence_expires_at: new Date(
        agora.getTime() + PRESENCA_EXPIRA_SEGUNDOS * 1000,
      ).toISOString(),
    },
    { requestId },
  );
}
