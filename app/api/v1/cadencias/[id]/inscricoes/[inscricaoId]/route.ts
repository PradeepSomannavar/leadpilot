/** Manual removal preserves history and prevents subsequent steps. */
import { randomUUID } from "node:crypto";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { cadenciasLigadas } from "@/lib/cadencias/modulo";
import { negocioVisivel } from "@/lib/cadencias/visibilidade";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
export const dynamic = "force-dynamic";
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string; inscricaoId: string }> }): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await cadenciasLigadas(admin, authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const { id, inscricaoId: enrollmentId } = await ctx.params;
  // Remove only an enrollment for a deal visible to the SESSION; the write uses service_role.
  const { data: target, error: targetError } = await admin.from("email_cadence_enrollments").select("lead_id").eq("organization_id", authz.org.orgId).eq("cadence_id", id).eq("id", enrollmentId).maybeSingle();
  if (targetError) return fail("internal_error", "We couldn't remove the enrollment.", 500, { requestId });
  const visible = target ? await negocioVisivel(authz.org.orgId, target.lead_id) : false;
  if (visible === "erro") return fail("internal_error", "We couldn't remove the enrollment.", 500, { requestId });
  if (!visible) return fail("not_found", "Active enrollment not found.", 404, { requestId });
  const { data, error } = await admin.from("email_cadence_enrollments").update({ status: "parada", motivo_parada: "manual", rastreio_consentido: false, processando_ate: null, processamento_id: null, parada_em: new Date().toISOString() }).eq("organization_id", authz.org.orgId).eq("cadence_id", id).eq("id", enrollmentId).eq("status", "ativa").select("id, lead_id").maybeSingle();
  if (error) return fail("internal_error", "We couldn't remove the enrollment.", 500, { requestId });
  if (!data) return fail("not_found", "Active enrollment not found.", 404, { requestId });
  await admin.from("email_cadence_events").insert({ organization_id: authz.org.orgId, cadence_id: id, enrollment_id: data.id, lead_id: data.lead_id, tipo: "parada", ator_user_id: authz.user.id });
  void audit({ action: "cadencia.lead_retirado", actorUserId: authz.user.id, organizationId: authz.org.orgId, resourceType: "email_cadence_enrollment", resourceId: data.id, requestId });
  return ok({ id: data.id, status: "parada" }, { requestId });
}
