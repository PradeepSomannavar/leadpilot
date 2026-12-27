import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/external-db/connections/:id — detail (any authenticated user)
 * PATCH  /api/v1/external-db/connections/:id — updates (admin) …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { encryptPassword } from "@/lib/external-db/credentials";
import { closePool } from "@/lib/external-db/drivers";
import { validateDatabaseHost } from "@/lib/external-db/guardas";
import { updateConnectionSchema } from "@/lib/external-db/schemas";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { ifModuleDisabled } from "../../_failure";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, organization_id, label, host, port, database_name, username, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, last_tested_at, last_test_ok, last_test_error, created_by, created_at, updated_at, source_mode, sources_count, db_type, last_test_notice";

/**
 * Writes (insert/update) come back from the BASE TABLE, which lacks the view's computed columns
 * (`sources_count` exists only in `external_db_connections_safe`).
 */
const TABLE_COLUMNS =
  "id, organization_id, label, host, port, database_name, username, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, last_tested_at, last_test_ok, last_test_error, created_by, created_at, updated_at, source_mode, db_type, last_test_notice";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const disabled = await ifModuleDisabled(requestId);
  if (disabled) return disabled;
  const { id } = await ctx.params;

  const authz = await requireRole("viewer", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("external_db_connections_safe")
    .select(SAFE_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Error querying the connection.", 500, { requestId });
  }
  if (!data) return fail("not_found", "Connection not found.", 404, { requestId });
  return ok(data, { requestId });
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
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

  const parsed = updateConnectionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;

  if (Object.keys(input).length === 0) {
    return fail("validation_failed", t("Nothing to update."), 422, { requestId });
  }

  if (input.host !== undefined) {
    const target = await validateDatabaseHost(input.host);
    if (!target.ok) {
      const dns = target.motivo === "dns_falhou" || target.motivo === "dns_vazio";
      return fail(
        dns ? "validation_failed" : "external_db_destination_blocked",
        dns
          ? t("Couldn't resolve the given address. Check the host.")
          : t("The given address isn't a destination allowed by the network policy."),
        422,
        { requestId, details: { motivo: target.motivo } },
      );
    }
  }

  const { password, ...fields } = input;
  const patch: Record<string, unknown> = { ...fields };
  if (password !== undefined) Object.assign(patch, encryptPassword(password));

  const admin = createAdminClient();
  const { data: updated, error } = await admin
    .from("external_db_connections")
    .update(patch)
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .select(TABLE_COLUMNS)
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return fail("external_db_label_in_use", t("There's already a connection with this name."), 409, {
        requestId,
      });
    }
    return fail("internal_error", "Error updating the connection.", 500, { requestId });
  }
  if (!updated) return fail("not_found", t("Connection not found."), 404, { requestId });

  // Changing host/port/tls/password creates a DIFFERENT connection: the old pool has to
  // die, otherwise the next read uses the old credential that is still alive.
  if (
    password !== undefined ||
    input.host !== undefined ||
    input.port !== undefined ||
    input.username !== undefined ||
    input.database_name !== undefined ||
    input.ssl_mode !== undefined
  ) {
    await closePool(id);
  }

  await audit({
    action: "external_db_connection.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: id,
    requestId,
    metadata: {
      campos: Object.keys(input),
      senha_trocada: password !== undefined,
    },
  });

  return ok(updated, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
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

  const admin = createAdminClient();
  const { data: removed, error } = await admin
    .from("external_db_connections")
    .delete()
    .eq("organization_id", activeOrg.orgId)
    .eq("id", id)
    .select("id, label")
    .maybeSingle();

  if (error) {
    return fail("internal_error", "Error removing the connection.", 500, { requestId });
  }
  if (!removed) return fail("not_found", t("Connection not found."), 404, { requestId });

  await closePool(id);

  await audit({
    action: "external_db_connection.deleted",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: id,
    requestId,
    metadata: { label: removed.label },
  });

  return ok({ id, deleted: true }, { requestId });
}
