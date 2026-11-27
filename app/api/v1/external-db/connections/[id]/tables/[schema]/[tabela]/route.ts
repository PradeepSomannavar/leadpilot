/** GET /api/v1/external-db/connections/:id/tables/:schema/:tabela */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { abrirAcesso } from "@/lib/external-db/acesso";
import { FonteNaoLiberadaError } from "@/lib/external-db/dialeto";
import { LeituraInvalidaError } from "@/lib/external-db/leitura";
import { leituraQuerySchema } from "@/lib/external-db/schemas";
import type { PedidoDeLeitura } from "@/lib/external-db/types";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { respostaDeAcesso, seModuloDesligado } from "../../../../../_falha";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; schema: string; tabela: string }> };

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const disabled = await seModuloDesligado(requestId);
  if (disabled) return disabled;
  const { id, schema, tabela: table } = await ctx.params;

  const authz = await requireRole("viewer", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const limit = await checkRateLimit(`external-db:read:${activeOrg.orgId}`, 120, 60);
  if (!limit.allowed) {
    return fail("rate_limited", t("Too many queries in a short time. Try again in a moment."), 429, {
      requestId,
    });
  }

  const sp = req.nextUrl.searchParams;
  const parsed = leituraQuerySchema.safeParse({
    limit: sp.get("limit") ?? undefined,
    offset: sp.get("offset") ?? undefined,
    order_by: sp.get("order_by") ?? undefined,
    order_desc: sp.get("order_desc") ?? undefined,
    colunas: sp.get("colunas") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid read parameters."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const query = parsed.data;

  const access = await abrirAcesso(createAdminClient(), activeOrg.orgId, id);
  if (!access.ok) return respostaDeAcesso(access.motivo, { requestId, idioma: authUser.idioma });

  const allowed = await access.dialeto.colunasDaTabela(schema, table);
  if (!allowed) {
    return fail("not_found", t("Table or view not found."), 404, { requestId });
  }

  const columns = (query.colunas ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const desc = query.order_desc === "true" || query.order_desc === "1";
  const readRequest: PedidoDeLeitura = {
    schema,
    tabela: table,
    colunas: columns,
    filtros: [],
    ...(query.order_by ? { ordem: { coluna: query.order_by, desc } } : {}),
    // The effective ceiling is the one configured on the connection, not the absolute one.
    limite: Math.min(query.limit, access.conexao.maxRows),
    offset: query.offset,
  };

  try {
    const result = await access.dialeto.lerTabela(readRequest, allowed, {
      limiteMax: access.conexao.maxRows,
    });

    await audit({
      action: "external_db_connection.read",
      actorUserId: authUser.id,
      organizationId: activeOrg.orgId,
      resourceType: "external_db_connection",
      resourceId: id,
      requestId,
      metadata: {
        schema,
        tabela: table,
        limite: result.limite,
        offset: result.offset,
        ...(query.order_by ? { order_by: query.order_by } : {}),
      },
    });

    return ok(result, { requestId });
  } catch (err) {
    if (err instanceof FonteNaoLiberadaError) {
      return fail("not_found", t("Table or view not found."), 404, { requestId });
    }
    if (err instanceof LeituraInvalidaError) {
      return fail("validation_failed", t("Invalid read request."), 422, {
        requestId,
        details: { motivo: err.message },
      });
    }
    return fail("upstream_unavailable", t("Couldn't query the external database right now."), 502, {
      requestId,
    });
  }
}
