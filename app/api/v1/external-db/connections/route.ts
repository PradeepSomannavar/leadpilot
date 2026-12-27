import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/external-db/connections — lists the active org's connections.
 * POST /api/v1/external-db/connections — creates a connection (admin).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { encryptPassword } from "@/lib/external-db/credentials";
import { validateDatabaseHost } from "@/lib/external-db/guardas";
import { createConnectionSchema } from "@/lib/external-db/schemas";
import { translate } from "@/lib/i18n/dicionario";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { ifModuleDisabled } from "../_failure";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, organization_id, label, host, port, database_name, username, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, last_tested_at, last_test_ok, last_test_error, created_by, created_at, updated_at, source_mode, sources_count, db_type, last_test_notice";

/**
 * Writes (insert/update) come back from the BASE TABLE, which lacks the view's computed columns
 * (`sources_count` exists only in `external_db_connections_safe`).
 */
const TABLE_COLUMNS =
  "id, organization_id, label, host, port, database_name, username, ssl_mode, enabled, max_rows, max_filters, max_response_bytes, customer_key_column, customer_key_kind, last_tested_at, last_test_ok, last_test_error, created_by, created_at, updated_at, source_mode, db_type, last_test_notice";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const disabled = await ifModuleDisabled(requestId);
  if (disabled) return disabled;
  const authz = await requireRole("viewer", { requestId, resource: "external_db_connections" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("external_db_connections_safe")
    .select(SAFE_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .order("label", { ascending: true });

  if (error) {
    return fail("internal_error", "Error listing connections.", 500, { requestId });
  }
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const disabled = await ifModuleDisabled(requestId);
  if (disabled) return disabled;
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

  const parsed = createConnectionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;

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

  const admin = createAdminClient();
  const { data: created, error } = await admin
    .from("external_db_connections")
    .insert({
      organization_id: activeOrg.orgId,
      db_type: input.db_type,
      label: input.label,
      host: input.host,
      port: input.port,
      database_name: input.database_name,
      username: input.username,
      ...encryptPassword(input.password),
      ssl_mode: input.ssl_mode,
      enabled: input.enabled,
      source_mode: "list",
      max_rows: input.max_rows,
      max_filters: input.max_filters,
      max_response_bytes: input.max_response_bytes,
      customer_key_column: input.customer_key_column,
      customer_key_kind: input.customer_key_kind,
      created_by: authUser.id,
    })
    .select(TABLE_COLUMNS)
    .single();

  if (error || !created) {
    if (error?.code === "23505") {
      return fail(
        "external_db_label_in_use",
        t("There's already a connection with this name."),
        409,
        { requestId },
      );
    }
    return fail("internal_error", "Error creating the connection.", 500, { requestId });
  }

  await audit({
    action: "external_db_connection.created",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "external_db_connection",
    resourceId: created.id,
    requestId,
    metadata: { label: input.label, host: input.host, port: input.port, ssl_mode: input.ssl_mode, source_mode: "list", db_type: input.db_type },
  });

  return ok(created, { status: 201, requestId });
}
