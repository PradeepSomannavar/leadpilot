import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/message-template-groups — quick reply groups for the active
 * organization, in display order (#3245). …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createGroupSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { positionBetween } from "@/lib/templates/ordem";

export const dynamic = "force-dynamic";
const COLS = "id, organization_id, name, ordem, created_at, updated_at";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const supabase = await createClient();
  // The final `id` breaks ties: concurrently created groups can share a
  // position, and the list must not reorder between visits to the screen.
  const { data, error } = await supabase
    .from("message_template_groups")
    .select(COLS)
    .eq("organization_id", org.orgId)
    .order("ordem", { ascending: true })
    .order("name", { ascending: true })
    .order("id", { ascending: true });
  if (error) return fail("internal_error", "Error listing the groups.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { user, org } = authz;

  const parsed = createGroupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  // The last position in the VISIBLE list (RLS + organization). `null` means
  // the list is empty, and `posicaoEntre(null, null)` returns the first step.
  const { data: lastGroup, error: lastGroupError } = await supabase
    .from("message_template_groups")
    .select("ordem")
    .eq("organization_id", org.orgId)
    .order("ordem", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastGroupError) return fail("internal_error", "Error creating the group.", 500, { requestId });
  const highestPosition = (lastGroup as { ordem: number } | null)?.ordem ?? null;
  const position = positionBetween(highestPosition, null);

  const { data, error } = await supabase
    .from("message_template_groups")
    .insert({ organization_id: org.orgId, name: parsed.data.name, ordem: position })
    .select(COLS)
    .single();
  if (error || !data) {
    // A duplicate name (unique per organization, ignoring case and whitespace)
    // is the only expected conflict here — 409 with the UI message, not …
    if (error?.code === "23505") {
      return fail("conflict", t("A group with that name already exists."), 409, { requestId });
    }
    return fail("internal_error", "Error creating the group.", 500, { requestId });
  }

  void audit({
    action: "template_group.created",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "message_template_group",
    resourceId: data.id,
    requestId,
    metadata: { name: parsed.data.name },
  });
  return ok(data, { requestId, status: 201 });
}
