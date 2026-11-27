/**
 * POST /api/v1/cobranca/assinatura/cancelar — the company cancels (spec §7f,
 * D-14):
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { limiteDoProvedorPorOrg, recusaDoProvedor } from "@/lib/cobranca/falhas";
import { adaptador } from "@/lib/cobranca/provedores";
import { sincronizar } from "@/lib/cobranca/sincronizar";
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST() {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cobranca_assinaturas", permiteOrgSuspensa: true });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const orgId = authz.org.orgId;

  const readRow = () =>
    admin
      .from("cobranca_assinaturas")
      .select("provedor, provedor_assinatura_id, proximo_vencimento, cancela_no_fim")
      .eq("organization_id", orgId)
      .maybeSingle();
  const { data, error } = await readRow();
  if (error) return fail("internal_error", "We couldn't read the subscription.", 500, { requestId });
  const row = data as { provedor: ProvedorDeCobranca | null; provedor_assinatura_id: string | null; proximo_vencimento: string | null; cancela_no_fim: boolean } | null;
  if (!row) return fail("not_found", "Your company has no billing plan.", 404, { requestId });
  if (!row.provedor || !row.provedor_assinatura_id) {
    return fail("state_conflict", "There's no paid subscription to cancel.", 409, { requestId });
  }
  if (row.cancela_no_fim) return ok({ changed: false, acesso_ate: row.proximo_vencimento }, { requestId });
  if (!(await limiteDoProvedorPorOrg(orgId))) {
    return fail("rate_limited", "Too many attempts in a row. Wait a minute and try again.", 429, { requestId, headers: { "Retry-After": "60" } });
  }

  try {
    await adaptador(row.provedor).cancelarNoFim(row.provedor_assinatura_id);
  } catch (e) {
    const r = recusaDoProvedor(e);
    return fail(r.code, r.message, r.status, { requestId });
  }
  // The provider has already canceled: the rest is ours. Write the flag directly (like the
  // `cancelar_no_provedor` branch of sincronizar) and audit WITH the actor before any re-read.
  const { error: markError } = await admin
    .from("cobranca_assinaturas")
    .update({ cancela_no_fim: true, updated_at: new Date().toISOString() })
    .eq("organization_id", orgId);
  if (markError) logger.error("cobranca: cancelamento feito no provedor mas não gravado", { requestId, organizationId: orgId, codigo: markError.code ?? null });
  void audit({
    action: "cobranca.assinatura_cancelada",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "cobranca_assinatura",
    resourceId: orgId,
    requestId,
    metadata: { motivo: "pedido_da_empresa" },
  });
  // Best effort: the screen only wants the date; the webhook and the cron reconcile the rest.
  await sincronizar(admin, orgId).catch((e: unknown) =>
    logger.error("cobranca: releitura depois de cancelar falhou", { requestId, organizationId: orgId, erro: e instanceof Error ? e.name : "desconhecido" }),
  );
  const after = await readRow();
  const accessUntil = (after.data as { proximo_vencimento: string | null } | null)?.proximo_vencimento ?? row.proximo_vencimento;
  return ok({ changed: true, acesso_ate: accessUntil }, { requestId });
}
