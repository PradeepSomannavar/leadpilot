import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/message-template-groups/[id] — renames the group (#3245).
 * DELETE /api/v1/message-template-groups/[id] — deletes the group.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, noContent, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { updateGroupSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";
const COLS = "id, organization_id, name, sort_order, created_at, updated_at";

interface GroupDbRow {
  id: string;
  organization_id: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

function mapGroupRow(row: GroupDbRow) {
  return {
    id: row.id,
    organization_id: row.organization_id,
    name: row.name,
    ordem: row.sort_order,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const parsed = updateGroupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("message_template_groups")
    .update({ name: parsed.data.name, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select(COLS)
    .maybeSingle();
  if (error) {
    if (error.code === "23505") {
      return fail("conflict", t("A group with that name already exists."), 409, { requestId });
    }
    return fail("internal_error", "Error renaming the group.", 500, { requestId });
  }
  if (!data) return fail("not_found", t("Group not found."), 404, { requestId });

  void audit({
    action: "template_group.updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "message_template_group",
    resourceId: data.id,
    requestId,
    metadata: { name: parsed.data.name },
  });
  return ok(mapGroupRow(data as unknown as GroupDbRow), { requestId });
}

export async function DELETE(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const supabase = await createClient();
  // Return `name` only for the audit: after deletion the row is gone, and the
  // "deleted group X" receipt needs the name to be readable.
  const { data: deleted, error } = await supabase
    .from("message_template_groups")
    .delete()
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select("id, name")
    .maybeSingle();
  if (error) return fail("internal_error", "Error deleting the group.", 500, { requestId });
  if (!deleted) return fail("not_found", t("Group not found."), 404, { requestId });

  void audit({
    action: "template_group.deleted",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "message_template_group",
    resourceId: deleted.id,
    requestId,
    metadata: { name: (deleted as { name: string }).name },
  });
  return noContent(requestId);
}
