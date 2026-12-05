import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/external-db/connections/:id/recipes/preview (admin) */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { readRecipesFromDatabase } from "@/lib/external-db/receitas/instancias";
import { recipeLimit } from "@/lib/external-db/receitas/limite";
import { receitaDe } from "@/lib/external-db/receitas/registro";
import { openAccess } from "@/lib/external-db/acesso";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { seModuloDesligado } from "../../../../_falha";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** The preview body: which instance and with which search parameters. */
const previewBodySchema = z
  .object({
    instancia_id: z.string().uuid().describe("The recipe instance to run."),
    busca: z
      .unknown()
      .optional()
      .describe("The recipe's search parameters (validated by its Zod schema)."),
  })
  .strict();

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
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

  const rateLimit = await checkRateLimit(`external-db:write:${activeOrg.orgId}`, 30, 60);
  if (!rateLimit.allowed) {
    return fail("rate_limited", t("Too many changes in a short time. Try again in a moment."), 429, {
      requestId,
    });
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = previewBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { instancia_id, busca } = parsed.data;

  // Loads the connection filtered by organization (the body's id never escapes from here).
  const admin = createAdminClient();
  const { data: connection, error: connectionError } = await admin
    .from("external_db_connections")
    .select("id, db_type, receitas, max_response_bytes, max_rows")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();

  if (connectionError) return fail("internal_error", "Error reading the connection.", 500, { requestId });
  if (!connection) return fail("not_found", t("Connection not found."), 404, { requestId });

  // The instance lives in the `receitas` column of the same row — organization already filtered.
  const loaded = readRecipesFromDatabase(connection.receitas);
  if (!loaded.ok) return fail("internal_error", "The connection's recipes are corrupted.", 500, { requestId });
  const instancia = loaded.instancias.find((i) => i.id === instancia_id);
  if (!instancia) return fail("not_found", t("Recipe not found in this connection."), 404, { requestId });

  const receita = receitaDe(instancia.receita);
  if (!receita) return fail("not_found", t("Recipe not found."), 404, { requestId });
  if (!receita.motores.includes(connection.db_type as "mysql" | "postgres")) {
    return fail(
      "receita_incompativel_com_o_motor",
      t("This recipe doesn't run on this connection's engine."),
      422,
      { requestId },
    );
  }

  // Validates the search parameters with the recipe's Zod.
  let validatedSearch: unknown;
  try {
    validatedSearch = receita.parametrosDaBusca.parse(busca ?? {});
  } catch (err) {
    return fail("validation_failed", t("Invalid search parameters."), 422, {
      requestId,
      details: err instanceof Error ? err.message : String(err),
    });
  }

  // Limit equal to the agent tool's — same math in
  // lib/external-db/receitas/limite.
  const { limiteItens: itemLimit, limiteMax: maxLimit } = recipeLimit({
    buscaLimite: (validatedSearch as { limite?: number }).limite,
    tetoDeItens: receita.tetoDeItens,
    maxRows: connection.max_rows,
    termos: (validatedSearch as { termos?: unknown[] })?.termos,
  });

  // The builder validates the search against the instance's mapping: a filter the
  // instance doesn't filter is an ERROR, never the whole list as if it had been …
  let sql = "";
  let values: unknown[] = [];
  try {
    const built = receita.montar(instancia.fixos, validatedSearch, itemLimit);
    sql = built.sql;
    values = built.valores;
  } catch (err) {
    if (err instanceof Error && err.name === "ErroDeFiltroDesconhecido") {
      return fail("validation_failed", t("Invalid search parameters."), 422, {
        requestId,
        details: err.message,
      });
    }
    return fail("falha_na_leitura", t("We couldn't query the source database right now."), 500, { requestId });
  }

  // The recipe's tables and columns come from the FIXED parameters: the WordPress recipe only
  // asks for the category tables when the administrator mapped any.
  const allowedTables = receita.tabelas(instancia.fixos);

  const access = await openAccess(admin, activeOrg.orgId, id);
  if (!access.ok) {
    return fail("acesso_negado", t("We couldn't open the connection."), 500, { requestId });
  }

  let result;
  try {
    result = await access.dialeto.executarReceita(
      { sql, valores: values, tabelas: allowedTables, colunasPorTabela: receita.colunas(instancia.fixos) },
      { limiteMax: maxLimit },
    );
  } catch (err) {
    if (err instanceof Error && err.name === "FonteNaoLiberadaError") {
      return fail("fonte_nao_liberada", t("A table in the recipe wasn't allowed by this connection's administrator."), 422, { requestId });
    }
    return fail("falha_na_leitura", t("We couldn't query the source database right now."), 500, { requestId });
  }

  await audit({
    action: "external_db_recipes.previewed",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: id,
    requestId,
    metadata: { instancia: instancia.id, receita: instancia.receita, linhas: result.linhas.length, colunas: result.colunas.length, truncado: !!result.truncado },
  });

  return ok(
    {
      instancia: { id: instancia.id, receita: instancia.receita, rotulo: instancia.rotulo },
      colunas: result.colunas,
      linhas: result.linhas,
      linhas_devolvidas: result.linhas.length,
      ...(result.truncado ? { truncado: true } : {}),
    },
    { requestId },
  );
}
