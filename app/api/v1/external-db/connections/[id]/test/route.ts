import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/external-db/connections/:id/test (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { loadConnection } from "@/lib/external-db/credenciais";
import { testConnection } from "@/lib/external-db/drivers";
import { validateDatabaseHost } from "@/lib/external-db/guardas";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { respostaDeAcesso, seModuloDesligado } from "../../../_falha";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabled = await seModuloDesligado(requestId);
  if (disabled) return disabled;
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const limit = await checkRateLimit(`external-db:test:${activeOrg.orgId}`, 10, 60);
  if (!limit.allowed) {
    return fail("rate_limited", t("Too many tests in a row. Try again in a moment."), 429, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const leitura = await loadConnection(admin, activeOrg.orgId, id);
  if (!leitura.ok) return respostaDeAcesso(leitura.motivo, { requestId, idioma: authUser.idioma });

  const target = await validateDatabaseHost(leitura.conexao.host);
  if (!target.ok) return respostaDeAcesso("host_bloqueado", { requestId, idioma: authUser.idioma });

  const result = await testConnection(leitura.conexao);
  const now = new Date().toISOString();

  await admin
    .from("external_db_connections")
    .update({
      last_tested_at: now,
      last_test_ok: result.ok,
      last_test_error: result.ok ? null : result.erro,
      last_test_aviso: result.ok ? (result.aviso ?? null) : null,
    })
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id);

  await audit({
    action: "external_db_connection.tested",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: id,
    requestId,
    metadata: { ok: result.ok },
  });

  return ok(
    result.ok ? { ok: true, testado_em: now, ...(result.aviso ? { aviso: result.aviso } : {}) } : { ok: false, erro: result.erro, testado_em: now },
    { requestId },
  );
}
