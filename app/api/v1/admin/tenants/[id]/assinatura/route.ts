/**
 * /api/v1/admin/tenants/[id]/assinatura — the installation owner decides
 * whether this company pays and which plan it uses (reseller billing spec §7g).
 */
import { type NextRequest, type NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { fail, ok, type ApiError } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { readTenantOrganization, readPlan, reactivateIfSuspendedForBilling } from "@/lib/cobranca/dono";
import { adapter } from "@/lib/cobranca/provedores";
import { switchOrganizationPlan } from "@/lib/cobranca/troca";
import type { SubscriptionState, BillingProvider } from "@/lib/cobranca/vocabulario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const bodySchema = z.strictObject({ plano_id: z.string().uuid() });
const DAY_MS = 86_400_000;
const CREATED_AT: SubscriptionState = "trial";
const COLUMNS = "organization_id, plano_id, plano_agendado_id, estado, trial_ate, provedor, prazo_extra_ate";

type routeHandler = { params: Promise<{ id: string }> };
type Open = { admin: SupabaseClient; ator: string; tenantId: string; requestId: string };

/**
 * Shared gate for all three handlers after impersonation: platform-admin
 * write access, feature flag, and tenant ID.
 */
async function openRoute({ params }: routeHandler): Promise<Open | { resposta: NextResponse<ApiError> }> {
  const { id: tenantId } = await params;
  const requestId = randomUUID();
  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminWrite();
  } catch (err) {
    return { resposta: platformAdminWriteFailure(err, requestId) };
  }
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cobranca")) || !z.string().uuid().safeParse(tenantId).success) {
    return { resposta: fail("not_found", "Not found", 404, { requestId }) };
  }
  return { admin, ator: adminCtx.user.id, tenantId, requestId };
}

function auditar(a: Open, action: "cobranca.plano_trocado" | "cobranca.isencao_definida", metadata: Record<string, unknown>) {
  void audit({
    action,
    actorUserId: a.ator,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: a.tenantId,
    resourceType: "cobranca_assinatura",
    resourceId: a.tenantId,
    requestId: a.requestId,
    metadata,
  });
}

export async function POST(req: NextRequest, currentRouteHandler: routeHandler) {
  const supportDenied = await requireSupportWrite((await currentRouteHandler.params).id);
  if (supportDenied) return supportDenied;
  const a = await openRoute(currentRouteHandler);
  if ("resposta" in a) return a.resposta;
  const { admin, tenantId, requestId } = a;

  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Enter the plan", 400, { requestId, details: body.error.flatten() });
  }
  const org = await readTenantOrganization(admin, tenantId);
  if (org === "erro") return fail("internal_error", "Couldn't read the company", 500, { requestId });
  if (!org) return fail("not_found", "Tenant not found", 404, { requestId });
  const plano = await readPlan(admin, body.data.plano_id);
  if (plano === "erro") return fail("internal_error", "Couldn't read the plan", 500, { requestId });
  if (!plano || plano.arquivado_em !== null) {
    return fail("plano_invalido", "Plan not found or archived.", 422, { requestId });
  }

  const { data: row, error } = await admin
    .from("cobranca_assinaturas")
    .insert({
      organization_id: tenantId,
      plano_id: plano.id,
      estado: CREATED_AT,
      trial_ate: new Date(Date.now() + plano.trial_dias * DAY_MS).toISOString(),
    })
    .select(COLUMNS)
    .single();
  if (error?.code === "23505") {
    return fail("state_conflict", "This company already has a subscription. Use Change plan.", 409, { requestId });
  }
  if (error || !row) return fail("internal_error", "Couldn't assign the plan", 500, { requestId });

  auditar(a, "cobranca.plano_trocado", { de: null, para: plano.id, quando: "atribuido" });
  return ok(row, { status: 201, requestId });
}

export async function PATCH(req: NextRequest, currentRouteHandler: routeHandler) {
  const supportDenied = await requireSupportWrite((await currentRouteHandler.params).id);
  if (supportDenied) return supportDenied;
  const a = await openRoute(currentRouteHandler);
  if ("resposta" in a) return a.resposta;
  const { admin, tenantId, requestId } = a;

  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Enter the plan", 400, { requestId, details: body.error.flatten() });
  }
  const r = await switchOrganizationPlan(admin, tenantId, body.data.plano_id, { origem: "dono" });
  if (!r.ok) return fail(r.code, r.message, r.status, { requestId, ...(r.details === undefined ? {} : { details: r.details }) });
  if (r.changed) auditar(a, "cobranca.plano_trocado", { de: r.de, para: body.data.plano_id, quando: r.quando });
  return ok(
    r.quando === "agendado"
      ? { changed: r.changed, plano_id: r.planoId, plano_agendado_id: r.planoAgendadoId, vale_a_partir_de: r.valeAPartirDe }
      : { changed: r.changed, plano_id: r.planoId },
    { requestId },
  );
}

export async function DELETE(_req: NextRequest, currentRouteHandler: routeHandler) {
  const supportDenied = await requireSupportWrite((await currentRouteHandler.params).id);
  if (supportDenied) return supportDenied;
  const a = await openRoute(currentRouteHandler);
  if ("resposta" in a) return a.resposta;
  const { admin, ator: actor, tenantId, requestId } = a;

  const org = await readTenantOrganization(admin, tenantId);
  if (org === "erro") return fail("internal_error", "Couldn't read the company", 500, { requestId });
  if (!org) return fail("not_found", "Tenant not found", 404, { requestId });

  const { data: readResult, error: readError } = await admin
    .from("cobranca_assinaturas")
    .select("plano_id, provedor, provedor_cliente_id")
    .eq("organization_id", tenantId)
    .maybeSingle();
  if (readError) return fail("internal_error", "Couldn't read the subscription", 500, { requestId });
  const row = readResult as { plano_id: string; provedor: BillingProvider | null; provedor_cliente_id: string | null } | null;

  let deletedRow: { plano_id: string } | null = null;
  if (row) {
    // Build the DELETE only after reading the provider, so a rejection leaves no pending request.
    let target: { provedor: BillingProvider; clienteId: string } | null = null; // null = row without a provider
    if (row.provedor && row.provedor_cliente_id) {
      let activeSubscriptions: number;
      try {
        activeSubscriptions = (await adapter(row.provedor).lerSituacao({ clienteRef: row.provedor_cliente_id })).assinaturasVivas;
      } catch (e) {
        logger.warn("cobranca.isencao_sem_leitura", { organization_id: tenantId, erro: e instanceof Error ? e.message : "desconhecido" });
        return fail(
          "provedor_indisponivel",
          "Couldn't confirm with the payment provider whether there are still charges. Nothing was deleted; try again.",
          503,
          { requestId },
        );
      }
      if (activeSubscriptions > 0) {
        return fail(
          "assinatura_viva_no_provedor",
          "This company still has an active subscription with the payment provider. Cancel it there before exempting.",
          409,
          { requestId },
        );
      }
      target = { provedor: row.provedor, clienteId: row.provedor_cliente_id };
    }
    const base = admin.from("cobranca_assinaturas").delete().eq("organization_id", tenantId);
    const { data, error } = await (target ? base.eq("provedor", target.provedor).eq("provedor_cliente_id", target.clienteId) : base.is("provedor", null))
      .select("plano_id")
      .maybeSingle();
    if (error) return fail("internal_error", "Couldn't make the company exempt", 500, { requestId });
    if (!data) {
      return fail("state_conflict", "The subscription changed while you were exempting it. Reload and try again.", 409, { requestId });
    }
    deletedRow = data as { plano_id: string };
  }

  // Run even when the row is missing: recover a company left billing-suspended
  // when an earlier attempt deleted the row but failed before reactivation.
  const reactivation = await reactivateIfSuspendedForBilling(admin, org, actor);
  if (!reactivation) {
    // As in PR 2: the row is already deleted, so this successful mutation must
    // be audited here or the company's former plan is lost on retry.
    if (deletedRow) auditar(a, "cobranca.isencao_definida", { plano_id: deletedRow.plano_id, reativada: false });
    return fail("internal_error", "The company's reactivation failed. Try again.", 500, { requestId });
  }
  const changed = !!deletedRow || reactivation.reativada;
  if (changed) {
    auditar(a, "cobranca.isencao_definida", { plano_id: deletedRow?.plano_id ?? null, reativada: reactivation.reativada });
  }
  return ok({ changed, reativada: reactivation.reativada }, { requestId });
}
