/** GET /api/v1/external-db/connections/:id/catalog (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { abrirAcesso } from "@/lib/external-db/acesso";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { respostaDeAcesso, seModuloDesligado } from "../../../_falha";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const disabled = await seModuloDesligado(requestId);
  if (disabled) return disabled;
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  // Its OWN key (every call goes LIVE to the customer's database), narrower
  // than the grid's: the full catalog is the most expensive read.
  const limit = await checkRateLimit(`external-db:catalog:${activeOrg.orgId}`, 30, 60);
  if (!limit.allowed) {
    return fail("rate_limited", t("Too many queries in a short time. Try again in a moment."), 429, {
      requestId,
    });
  }

  const access = await abrirAcesso(createAdminClient(), activeOrg.orgId, id);
  if (!access.ok) return respostaDeAcesso(access.motivo, { requestId, idioma: authUser.idioma });

  try {
    const tables = await access.dialeto.catalogoCompleto();

    await audit({
      action: "external_db_connection.read",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "external_db_connection",
      resourceId: id,
      requestId,
      metadata: { escopo: "catalogo_completo", tabelas: tables.length },
    });

    return ok({ tabelas: tables }, { requestId });
  } catch {
    return fail(
      "upstream_unavailable",
      t("Couldn't read the external database's catalog right now."),
      502,
      { requestId },
    );
  }
}
