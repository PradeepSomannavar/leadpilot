import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  buscarTabelaDeValores,
  lerItemPorCodigo,
  listarItensDaTabela,
} from "@/lib/tabela-de-valores/store";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

type Ctx = { params: Promise<{ id: string }> };

const parameters = z.object({
  codigo: z.string().trim().min(1).max(60).optional(),
  busca: z.string().trim().max(120).optional(),
  limite: z.coerce.number().int().min(1).max(2_000).optional(),
});

/** GET /api/v1/tabelas-de-valores/{id}/itens — look up items by procedure. */
export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  // SESSION-ONLY reads: the table price is display data. The token entry point
  // for the agent is the tool in the next slice, with its own scope — opening …
  const authz = await requireRole("viewer", { requestId, resource: "tabela_de_valores" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { id: tableId } = await ctx.params;
  const filter = parameters.safeParse(
    Object.fromEntries(new URL(req.url).searchParams),
  );
  if (!filter.success)
    return fail("validation_failed", t("Invalid parameters."), 422, {
      requestId,
      headers,
      details: filter.error.flatten().fieldErrors as Record<string, unknown>,
    });

  const pool = getRequestPool();
  const org = authz.org.orgId;
  const table = await buscarTabelaDeValores(pool, org, tableId);
  if (!table) return fail("not_found", t("Price table not found."), 404, { requestId, headers });

  if (filter.data.codigo) {
    const item = await lerItemPorCodigo(pool, org, tableId, filter.data.codigo);
    if (!item)
      return fail("not_found", t("Procedure not found in this table."), 404, {
        requestId,
        headers,
      });
    return ok({ tabela: table.nome, item }, { requestId, headers });
  }

  const items = await listarItensDaTabela(pool, org, tableId, {
    limite: filter.data.limite,
    busca: filter.data.busca ?? null,
  });
  return ok({ tabela: table.nome, itens: items, total: items.length }, { requestId, headers });
}
