import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/external-db/connections/:id/sources (any authenticated user)
 * PUT /api/v1/external-db/connections/:id/sources (admin)
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { readSourcesFromDatabase, sourcesToDatabase } from "@/lib/external-db/sources";
import { updateSourcesSchema } from "@/lib/external-db/schemas";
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
    .select("source_mode, sources")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) return fail("internal_error", "Error reading the sources.", 500, { requestId });
  if (!data) return fail("not_found", t("Connection not found."), 404, { requestId });

  // A corrupted list comes back EMPTY: what the assistant sees in that case is nothing,
  // and the screen must show the same (fail closed).
  const loaded = readSourcesFromDatabase(data.sources);
  return ok(
    { source_mode: data.source_mode as string, sources: loaded.ok ? loaded.fontes : [] },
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

  const parsed = updateSourcesSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { source_mode, sources } = parsed.data;

  const { data: updated, error } = await createAdminClient()
    .from("external_db_connections")
    .update({ source_mode, sources: sourcesToDatabase(sources) })
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .select("source_mode, sources")
    .maybeSingle();

  if (error) return fail("internal_error", "Error saving the sources.", 500, { requestId });
  if (!updated) return fail("not_found", t("Connection not found."), 404, { requestId });

  await audit({
    action: "external_db_sources.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: id,
    requestId,
    metadata: { source_mode, fontes: sources.length },
  });

  return ok({ source_mode: updated.source_mode as string, sources }, { requestId });
}
