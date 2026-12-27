import { requireSupportWrite } from "@/lib/impersonate/support";
/** PATCH /api/v1/demandas/[id] — sets the NEXT STEP for an open request. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const stepSchema = z.object({
  proximo_passo: z.string().trim().min(3).max(500),
  /** Absolute ISO 8601. Optional: not every step is scheduled. */
  proximo_passo_em: z.string().datetime({ offset: true }).nullish(),
});

const closeSchema = z.object({
  action: z.literal("encerrar"),
  expected_revision: z.number().int().positive(),
  desfecho: z.enum(["resolvida", "convertida", "nao_procede", "encerrada_pelo_cliente", "perdida", "expirada_sem_resposta"]),
});
const patchSchema = z.union([closeSchema, stepSchema]);

const OUTCOME_TO_DB: Record<string, string> = {
  resolvida: "resolved",
  convertida: "converted",
  nao_procede: "not_substantiated",
  encerrada_pelo_cliente: "closed_by_customer",
  perdida: "lost",
  expirada_sem_resposta: "expired_without_reply",
};

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "demandas" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { org: activeOrg, user } = authz;

  let requestBody: unknown;
  try {
    requestBody = await req.json();
  } catch {
    return fail("validation_failed", t("Invalid body."), 422, { requestId });
  }
  const parsed = patchSchema.safeParse(requestBody);
  if (!parsed.success) {
    return fail(
      "validation_failed",
      t("The next step needs to be between 3 and 500 characters."),
      422,
      { details: parsed.error.flatten().fieldErrors as Record<string, unknown>, requestId },
    );
  }

  const admin = createAdminClient();

  if ("action" in parsed.data) {
    const { data, error } = await admin.rpc("fn_request_close", {
      p_org: activeOrg.orgId, p_demanda: id, p_expected: parsed.data.expected_revision,
      p_desfecho: OUTCOME_TO_DB[parsed.data.desfecho] ?? parsed.data.desfecho, p_actor: user.id,
    });
    // PT409: stale revision (migration 0654). 40001: database predates 0654.
    const conflict = error?.code === "PT409" || error?.code === "40001";
    if (error) return fail(conflict ? "conflict" : error.code === "P0002" ? "not_found" : "internal_error",
      conflict ? "This request changed. Refresh before closing it." : error.message,
      conflict ? 409 : error.code === "P0002" ? 404 : 500, { requestId });
    void audit({ action: "demanda.encerrada", actorUserId: user.id, organizationId: activeOrg.orgId,
      resourceType: "demanda", resourceId: id, requestId, metadata: { desfecho: parsed.data.desfecho } });
    return ok(data, { requestId });
  }

  // Service role bypasses RLS: `organization_id` comes from the authenticated
  // CONTEXT, never the body, and explicitly filters the update.
  const { data, error } = await admin
    .from("requests")
    .update({
      next_step: parsed.data.proximo_passo,
      next_step_at: parsed.data.proximo_passo_em ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .is("closed_at", null)
    .select("id, next_step, next_step_at")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  // PostgREST treats zero rows like success — this is exactly how the known
  // `organizations` bug gives a false positive.
  if (!data) {
    return fail("not_found", t("Case not found, or already closed."), 404, { requestId });
  }

  void audit({
    action: "demanda.proximo_passo_definido",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "demanda",
    resourceId: id,
    requestId,
    metadata: {
      proximo_passo: parsed.data.proximo_passo,
      proximo_passo_em: parsed.data.proximo_passo_em ?? null,
    },
  });

  return ok(data, { requestId });
}
