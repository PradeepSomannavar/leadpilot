import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/followups/promises/:id/cancel (manager+) — a pessoa desmarca
 * um RETORNO agendado (a promessa avulsa, `cron_jobs`), não um enrollment do …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { cancelaRetornoNoCrm } from "@/lib/followup/retorno-crm";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteCtx = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await requireRole("manager", { requestId, resource: "followup_promises" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;

  // Admin client porque a operação compartilhada escreve atividade e lê o
  // negócio dono do contato;
  const resultado = await cancelaRetornoNoCrm(
    {
      admin: createAdminClient(),
      orgId: org.orgId,
      actor: { type: "user", id: user.id },
      requestId,
    },
    id,
    // Motivo fixo e legível: quem cancela pela fila não escreve texto, e o que
    // importa para o agente é QUEM desmarcou, não uma justificativa inventada.
    { motivo: "unmarked by a team member" },
  );

  if (!resultado.ok) {
    if (resultado.codigo === "nao_encontrado") {
      return fail("not_found", t("Follow-up not found."), 404, { requestId });
    }
    return fail("already_terminal", t("This follow-up has already happened or was already canceled."), 409, {
      requestId,
    });
  }

  void audit({
    action: "followup.cancelled",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "cron_job",
    resourceId: id,
    requestId,
    metadata: {
      actor_type: "user",
      via: "fila",
      contact_id: resultado.retorno.contactId,
      lead_id: resultado.alvo?.leadId ?? null,
    },
  });

  return ok(
    {
      id: resultado.retorno.id,
      status: "cancelado",
      cancelled_at: resultado.retorno.canceladoEm,
    },
    { requestId },
  );
}
