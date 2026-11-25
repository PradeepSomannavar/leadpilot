/**
 * GET  /api/v1/cadencias/:id/inscricoes — who is (or has been) enrolled in this
 * cadence, for the "Activity" tab. …
 */
import { randomUUID } from "node:crypto";
import { codificarPagina, lerPagina, paginaSchema } from "@/lib/cadencias/paginacao";
import { cadenciasLigadas } from "@/lib/cadencias/modulo";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { inscreverLeadSchema } from "@/lib/cadencias/schemas";
import { negocioVisivel } from "@/lib/cadencias/visibilidade";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const { id } = await ctx.params;

  const pageResult = paginaSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!pageResult.success) return fail("validation_failed", "Invalid query.", 422, { requestId });
  const { limit, cursor } = pageResult.data;
  const afterCursor = cursor ? lerPagina(cursor) : null;
  if (cursor && !afterCursor) return fail("invalid_cursor", "Invalid cursor.", 400, { requestId });

  const supabase = await createClient();
  let query = supabase
    .from("email_cadence_enrollments")
    .select(
      "id, lead_id, contact_id, status, motivo_parada, origem, passo_atual_id, proximo_em, " +
        "emails_enviados, aberturas, concluida_em, parada_em, created_at, rastreio_consentido, ultimo_erro, crm_leads(title)",
    )
    .eq("organization_id", authz.org.orgId)
    .eq("cadence_id", id)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(limit + 1);
  if (afterCursor) query = query.or(`created_at.lt.${afterCursor.instante},and(created_at.eq.${afterCursor.instante},id.lt.${afterCursor.id})`);
  const { data, error } = await query;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const result = rows.slice(0, limit);
  const lastRow = result.at(-1) as unknown as { created_at: string; id: string } | undefined;
  return ok(result, { requestId, meta: { cursor: hasMore && lastRow ? codificarPagina(lastRow.created_at, lastRow.id) : null, has_more: hasMore } });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;
  const { id: cadenceId } = await ctx.params;

  const parsed = inscreverLeadSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId, details: parsed.error.flatten() });
  }
  const { lead_id: leadId, rastreio_consentido: trackingConsent } = parsed.data;

  // The RPC runs as service_role; the requester may enroll only a deal visible to the SESSION
  // (RLS on crm_leads, fn_can_view_lead) — the same rule as the deal routes.
  const visible = await negocioVisivel(org.orgId, leadId);
  if (visible === "erro") return fail("internal_error", t("We couldn't enroll the deal."), 500, { requestId });
  if (!visible) return fail("not_found", t("Deal not found."), 404, { requestId });

  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("fn_cadencia_inscrever", {
    p_organization_id: org.orgId, p_cadence_id: cadenceId, p_lead_id: leadId,
    p_actor: user.id, p_rastreio_consentido: trackingConsent,
  });
  if (error) {
    if (error.code === "23505") return fail("cadencia_inscricao_existente", t("This lead is already in this cadence."), 409, { requestId });
    const messages: Record<string, { texto: string; status: number }> = {
      cadencia_modulo_indisponivel: { texto: "Module unavailable.", status: 404 },
      cadencia_nao_encontrada: { texto: "Sequence not found.", status: 404 },
      cadencia_estado_invalido: { texto: "Only an active cadence accepts new enrollments.", status: 409 },
      cadencia_lead_indisponivel: { texto: "Lead not found in this organization.", status: 409 },
      cadencia_sem_email: { texto: "This lead has no email to receive the cadence.", status: 409 },
      cadencia_contato_restrito: { texto: "This contact can't receive sequences based on their recorded preferences.", status: 409 },
      cadencia_descadastrado: { texto: "This contact already asked not to receive emails from this organization.", status: 409 },
    };
    const rejection = messages[error.message];
    if (rejection) return fail(error.message, t(rejection.texto), rejection.status, { requestId });
    return fail("internal_error", t("We couldn't enroll the deal."), 500, { requestId });
  }
  if (!data || typeof data !== "object" || typeof data.id !== "string") return fail("internal_error", t("We couldn't enroll the deal."), 500, { requestId });
  const enrollment = data as { id: string };

  void audit({
    action: "cadencia.lead_inscrito",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "email_cadence_enrollment",
    resourceId: enrollment.id,
    requestId,
    metadata: { cadence_id: cadenceId, lead_id: leadId },
  });

  return ok(data, { requestId, status: 201 });
}
