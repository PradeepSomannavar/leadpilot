/** Installation is a server decision; usage is an explicit decision by each organization. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
export const dynamic = "force-dynamic";
const schema = z.object({ enabled: z.boolean() }).strict();
export async function PATCH(req: NextRequest): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Invalid data.", 422, { requestId });
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "cadencias"))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const { data, error } = await admin.rpc("fn_cadencias_configurar", { p_organization_id: authz.org.orgId, p_enabled: parsed.data.enabled });
  if (error || data !== true) return fail("internal_error", "We couldn't save the settings.", 500, { requestId });
  void audit({ action: "cadencia.settings_updated", actorUserId: authz.user.id, organizationId: authz.org.orgId, resourceType: "organization", resourceId: authz.org.orgId, requestId, metadata: { enabled: parsed.data.enabled } });
  return ok(parsed.data, { requestId });
}
