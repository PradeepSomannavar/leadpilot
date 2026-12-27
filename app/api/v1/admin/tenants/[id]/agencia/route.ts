import { randomUUID } from "node:crypto";
import { ifAgenciesDisabled } from "@/lib/agencies/module";
import { z } from "zod";
import { type NextRequest } from "next/server";
import { agencySettingsSchema } from "@/lib/agencies/schema";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  requirePlatformAdminWrite,
  platformAdminWriteFailure,
} from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  const moduleDisabled = await ifAgenciesDisabled(requestId);
  if (moduleDisabled) return moduleDisabled;
  const id = z
    .string()
    .uuid()
    .safeParse((await params).id);
  const input = agencySettingsSchema.safeParse(await req.json().catch(() => null));
  if (!id.success || !input.success)
    return fail("validation_error", "Invalid agency settings.", 422, { requestId });
  const denied = await requireSupportWrite();
  if (denied) return denied;
  let ctx;
  try {
    ctx = await requirePlatformAdminWrite();
  } catch (error) {
    return platformAdminWriteFailure(error, requestId);
  }
  const db = createAdminClient();
  const { data: org, error: orgError } = await db
    .from("organizations")
    .select("id")
    .eq("id", id.data)
    .maybeSingle();
  if (orgError)
    return fail("internal_error", "Couldn't look up the organization.", 500, { requestId });
  if (!org) return fail("not_found", "Organization not found.", 404, { requestId });
  const { error } = await db
    .from("agency_settings")
    .upsert(
      {
        organization_id: org.id,
        enabled: input.data.habilitada,
        client_limit: input.data.limite_clientes,
        ...(input.data.clientes_inclusos !== undefined
          ? { clients_included: input.data.clientes_inclusos }
          : {}),
      },
      { onConflict: "organization_id" },
    );
  if (error)
    return fail(
      "conflict",
      "Couldn't set up the agency. Client organizations can't manage other organizations.",
      409,
      { requestId },
    );
  await audit({
    action: "org.updated",
    actorUserId: ctx.user.id,
    organizationId: org.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "organization",
    resourceId: org.id,
    requestId,
    metadata: { agencia: input.data },
  });
  return ok(input.data, { requestId });
}
