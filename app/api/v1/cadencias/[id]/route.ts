/** GET /api/v1/cadencias/:id — the sequence, including steps and configuration. */
import { problemasParaAtivar } from "@/lib/cadencias/ativacao";
import type { Cadencia } from "@/lib/cadencias/tipos";
import { randomUUID } from "node:crypto";
import { cadenciasLigadas } from "@/lib/cadencias/modulo";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { validarPassos } from "@/lib/cadencias/arvore";
import { editarCadenciaSchema, mudarStatusDaCadenciaSchema } from "@/lib/cadencias/schemas";
import type { Passo } from "@/lib/cadencias/tipos";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const COLUMNS =
  "id, name, status, configuracao, passos, versao, created_at, updated_at, created_by, updated_by";

async function loadCadence(supabase: ReturnType<typeof createAdminClient>, orgId: string, id: string) {
  const { data } = await supabase
    .from("email_cadences")
    .select(COLUMNS)
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  return data as { id: string; status: "rascunho" | "ativa" | "pausada"; versao: number; passos: Passo[]; configuracao: Cadencia["configuracao"] } | null;
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;

  const supabase = await createClient();
  const { data } = await supabase
    .from("email_cadences")
    .select(COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return fail("cadencia_nao_encontrada", t("Sequence not found."), 404, { requestId });

  return ok(data, { requestId });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await ctx.params;

  const requestBody = await req.json().catch(() => null);
  const isStatusUpdate = requestBody && typeof requestBody === "object" && "status" in requestBody;

  const supabase = createAdminClient();
  const current = await loadCadence(supabase, org.orgId, id);
  if (!current) return fail("cadencia_nao_encontrada", t("Sequence not found."), 404, { requestId });

  if (isStatusUpdate) {
    const parsed = mudarStatusDaCadenciaSchema.safeParse(requestBody);
    if (!parsed.success) {
      return fail("validation_failed", t("Invalid data."), 422, { requestId, details: parsed.error.flatten() });
    }
    const nextStatus = parsed.data.status;

    const validTransitions: Record<string, string[]> = {
      rascunho: ["ativa"],
      ativa: ["pausada"],
      pausada: ["ativa", "rascunho"],
    };
    if (!validTransitions[current.status]?.includes(nextStatus)) {
      return fail(
        "cadencia_estado_invalido",
        t("Can't change from {{de}} to {{para}}.")
          .replace("{{de}}", current.status)
          .replace("{{para}}", nextStatus),
        409,
        { requestId },
      );
    }

    if (nextStatus === "ativa") {
      const steps = current.passos;
      if (steps.length === 0) {
        return fail("cadencia_sem_passos", t("The sequence needs at least one email."), 422, { requestId });
      }
      const issues = problemasParaAtivar({ passos: steps, configuracao: current.configuracao }, t);
      if (issues.length > 0) return fail("validation_failed", issues[0]!, 422, { requestId });
      if (validarPassos(steps).size > 0) {
        return fail("cadencia_sem_passos", t("Some steps have problems — they are marked in red."), 422, {
          requestId,
        });
      }
    }

    const { data, error } = await supabase
      .from("email_cadences")
      .update({ status: nextStatus, updated_by: user.id, versao: current.versao + 1, updated_at: new Date().toISOString() })
      .eq("organization_id", org.orgId)
      .eq("id", id)
      .eq("status", current.status).eq("versao", current.versao)
      .select(COLUMNS)
      .maybeSingle();
    if (error) return fail("internal_error", error.message, 500, { requestId });
    if (!data) {
      return fail("cadencia_estado_invalido", t("The cadence's status changed. Reload the screen."), 409, { requestId });
    }

    if (nextStatus === "ativa" || nextStatus === "pausada") {
      void audit({
        action: nextStatus === "ativa" ? "cadencia.activated" : "cadencia.paused",
        actorUserId: user.id,
        organizationId: org.orgId,
        resourceType: "email_cadence",
        resourceId: id,
        requestId,
      });
    }

    return ok(data, { requestId });
  }

  // ═══ Content editing (name/configuration/steps) ═══
  if (current.status === "ativa") {
    return fail(
      "cadencia_nao_editavel",
      t("The sequence is live. To edit the steps or settings, pause it first."),
      409,
      { requestId },
    );
  }

  const parsed = editarCadenciaSchema.safeParse(requestBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const input = parsed.data;

  const changes: Record<string, unknown> = { updated_by: user.id, versao: current.versao + 1, updated_at: new Date().toISOString() };
  if (input.name !== undefined) changes.name = input.name;
  if (input.configuracao !== undefined) changes.configuracao = input.configuracao;
  if (input.passos !== undefined) {
    const { data: activeEnrollments, error: enrollmentsError } = await supabase.from("email_cadence_enrollments").select("id").eq("organization_id", org.orgId).eq("cadence_id", id).eq("status", "ativa").limit(1);
    if (enrollmentsError) return fail("internal_error", t("We couldn't load the enrollments."), 500, { requestId });
    if (activeEnrollments?.length) return fail("cadencia_nao_editavel", t("Finish or remove the active enrollments before changing the steps."), 409, { requestId });
    changes.passos = input.passos;
    // Every edit already increments the revision; writing compares against the original read.
  }

  const { data, error } = await supabase
    .from("email_cadences")
    .update(changes)
    .eq("organization_id", org.orgId)
    .eq("id", id).eq("status", current.status).eq("versao", current.versao)
    .select(COLUMNS)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("cadencia_estado_invalido", t("The cadence's status changed. Reload the screen."), 409, { requestId });

  // Editing a draft/paused sequence is NOT audited — nothing has been sent,
  // following the same rule as `campaign.*` (draft edits are not audited).
  return ok(data, { requestId });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await ctx.params;

  const supabase = createAdminClient();
  const current = await loadCadence(supabase, org.orgId, id);
  if (!current) return fail("cadencia_nao_encontrada", t("Sequence not found."), 404, { requestId });
  if (current.status === "ativa") {
    return fail("cadencia_nao_editavel", t("The cadence is live. Pause it before deleting."), 409, { requestId });
  }

  const { data: enrollmentHistory, error: enrollmentHistoryError } = await supabase.from("email_cadence_enrollments")
    .select("id").eq("organization_id", org.orgId).eq("cadence_id", id).limit(1);
  if (enrollmentHistoryError) return fail("internal_error", t("We couldn't load the enrollments."), 500, { requestId });
  if (enrollmentHistory?.length) return fail("cadencia_nao_editavel", t("This sequence has enrollments. Pause it to keep the history and the unsubscribes."), 409, { requestId });

  const { data: deletedCadence, error } = await supabase
    .from("email_cadences")
    .delete()
    .eq("organization_id", org.orgId)
    .eq("id", id).eq("status", current.status).eq("versao", current.versao).select("id").maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!deletedCadence) return fail("cadencia_estado_invalido", t("The cadence's status changed. Reload the screen."), 409, { requestId });

  void audit({
    action: "cadencia.deleted",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "email_cadence",
    resourceId: id,
    requestId,
  });

  return ok({ id, deleted: true }, { requestId });
}
