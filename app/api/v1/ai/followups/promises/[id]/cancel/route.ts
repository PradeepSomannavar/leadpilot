import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/followups/promises/:id/cancel (manager+) — the person unmarks
 * a scheduled RETURN (the standalone promise, `cron_jobs`), not an enrollment of …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { cancelCallbackInCrm } from "@/lib/followup/retorno-crm";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";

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
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;

  // Admin client because the shared operation writes activity and reads the
  // business that owns the contact;
  const result = await cancelCallbackInCrm(
    {
      admin: createAdminClient(),
      orgId: org.orgId,
      actor: { type: "user", id: user.id },
      requestId,
    },
    id,
    // Fixed, readable reason: whoever cancels from the queue doesn't write text, and what
    // matters to the agent is WHO unmarked it, not an invented justification.
    { motivo: "unmarked by a team member" },
  );

  if (!result.ok) {
    if (result.codigo === "nao_encontrado") {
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
      contact_id: result.retorno.contactId,
      lead_id: result.alvo?.leadId ?? null,
    },
  });

  return ok(
    {
      id: result.retorno.id,
      status: "cancelado",
      cancelled_at: result.retorno.canceladoEm,
    },
    { requestId },
  );
}
