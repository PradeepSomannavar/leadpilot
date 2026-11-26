/**
 * POST /api/v1/cobranca/assinatura/gerenciar — the provider portal, where the
 * company changes its card and views invoices (spec §13).
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { limiteDoProvedorPorOrg, recusaDoProvedor } from "@/lib/cobranca/falhas";
import { adaptador } from "@/lib/cobranca/provedores";
import { urlDoPainelDaEmpresa } from "@/lib/cobranca/url";
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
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

  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("provedor, provedor_cliente_id")
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "We couldn't read the subscription.", 500, { requestId });
  const row = data as { provedor: ProvedorDeCobranca | null; provedor_cliente_id: string | null } | null;
  const withoutPortal = () => fail("sem_portal", "Your company doesn't have a subscription with the payment provider yet.", 409, { requestId });
  if (!row?.provedor || !row.provedor_cliente_id) return withoutPortal();
  if (!(await limiteDoProvedorPorOrg(authz.org.orgId))) {
    return fail("rate_limited", "Too many attempts in a row. Wait a minute and try again.", 429, { requestId, headers: { "Retry-After": "60" } });
  }
  try {
    const url = await adaptador(row.provedor).urlDeGerenciar({ clienteRef: row.provedor_cliente_id, urlDeVolta: urlDoPainelDaEmpresa() });
    return url ? ok({ url }, { requestId }) : withoutPortal();
  } catch (e) {
    const r = recusaDoProvedor(e);
    return fail(r.code, r.message, r.status, { requestId });
  }
}
