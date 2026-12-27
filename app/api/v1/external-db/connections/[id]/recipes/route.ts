import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/external-db/connections/:id/recipes (any authenticated user)
 * PUT /api/v1/external-db/connections/:id/recipes (admin)
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { updateRecipesSchema, InvalidFixedParamsError, validateRecipeFixedParams, readRecipesFromDatabase, recipesToDatabase } from "@/lib/external-db/recipes/instances";
import { receitaDe } from "@/lib/external-db/recipes/record";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

import { ifModuleDisabled } from "../../../_failure";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const disabled = await ifModuleDisabled(requestId);
  if (disabled) return disabled;
  const { id } = await ctx.params;

  const authz = await requireRole("viewer", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { data, error } = await createAdminClient()
    .from("external_db_connections")
    .select("recipes")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) return fail("internal_error", "Error reading the recipes.", 500, { requestId });
  if (!data) return fail("not_found", t("Connection not found."), 404, { requestId });

  // Invalid raw data → empty list: what the assistant sees is nothing, fail closed.
  const loaded = readRecipesFromDatabase(data.recipes);
  return ok(
    { receitas: loaded.ok ? loaded.instancias : [] },
    { requestId },
  );
}

export async function PUT(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabled = await ifModuleDisabled(requestId);
  if (disabled) return disabled;
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const limit = await checkRateLimit(`external-db:write:${activeOrg.orgId}`, 30, 60);
  if (!limit.allowed) {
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

  const parsed = updateRecipesSchema.safeParse(rawBody);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const strings = issue.path.filter((p) => typeof p === "string");
      const key = strings.length > 0 ? strings[strings.length - 1]! : "receitas";
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: { fieldErrors },
    });
  }
  const { receitas: recipes } = parsed.data;

  // Invalid fixed parameters are an input error: 422 before any read of the database.
  for (const inst of recipes) {
    try {
      validateRecipeFixedParams(inst.receita, inst.fixos);
    } catch (err) {
      // The per-FIELD reasons (the recipe's Zod writes them in Portuguese) go in
      // the 422:
      const fieldErrors =
        err instanceof InvalidFixedParamsError ? err.fieldErrors : undefined;
      return fail(
        "validation_failed",
        t("The recipe's fixed parameters are invalid."),
        422,
        {
          requestId,
          details: fieldErrors
            ? { fieldErrors }
            : err instanceof Error
              ? err.message
              : String(err),
        },
      );
    }
  }

  // Loads the connection to check the engine (db_type) before writing.
  const admin = createAdminClient();
  const { data: connection, error: connectionError } = await admin
    .from("external_db_connections")
    .select("db_type, recipes")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();

  if (connectionError) return fail("internal_error", "Error reading the connection.", 500, { requestId });
  if (!connection) return fail("not_found", t("Connection not found."), 404, { requestId });

  // If any recipe only accepts mysql, the connection must be mysql.
  let incompatibleRecipes = false;
  for (const inst of recipes) {
    const receita = receitaDe(inst.receita);
    if (receita && !receita.motores.includes(connection.db_type as "mysql" | "postgres")) {
      incompatibleRecipes = true;
    }
  }
  if (incompatibleRecipes) {
    return fail(
      "revenue_incompatible_with_engine",
      t("This connection doesn't accept one of the chosen recipes (the database is the wrong engine)."),
      422,
      { requestId },
    );
  }

  const { data: updated, error } = await admin
    .from("external_db_connections")
    .update({ recipes: recipesToDatabase(recipes) })
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .select("recipes")
    .maybeSingle();

  if (error) return fail("internal_error", "Error saving the recipes.", 500, { requestId });
  if (!updated) return fail("not_found", t("Connection not found."), 404, { requestId });

  const loaded = readRecipesFromDatabase(updated.recipes);
  const activeCount = loaded.ok ? loaded.instancias.filter((i) => i.ativa).length : 0;

  await audit({
    action: "external_db_recipes.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: id,
    requestId,
    metadata: { receitas: recipes.length, ativas: activeCount },
  });

  return ok(
    { receitas: loaded.ok ? loaded.instancias : [] },
    { requestId },
  );
}
