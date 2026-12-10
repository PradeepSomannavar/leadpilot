import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";
import { isModuleEnabled } from "@/lib/installation/modules";

export const dynamic = "force-dynamic";
const patchSchema = z.object({
  enabled: z.boolean(),
  default_valid_days: z.number().int().positive().max(365),
  default_conditions: z.string().max(4000).nullable(),
  // N2 — intentionally OPTIONAL, not required as the plan stated:
  followup_dias: z.number().int().positive().max(365).optional(),
  avisar_no_whatsapp: z.boolean().optional(),
});

/**
 * Doc 79: when the module is disabled for the INSTALLATION, this route does not exist:
 * no organization can see or enable Proposals.
 */
async function ifModuleDisabled(requestId: string): Promise<Response | null> {
  if (await isModuleEnabled(createAdminClient(), "propostas")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "organizations" });
  if (!authz.ok) return authz.response;
  const isDisabled = await ifModuleDisabled(requestId);
  if (isDisabled) return isDisabled;
  const supabase = await createClient();
  const { data } = await supabase.from("organizations").select("settings").eq("id", authz.org.orgId).single();
  const savedProposals = (data?.settings as Record<string, unknown> | null)?.proposals as Record<string, unknown> | null;
  // N2 — the `followup_dias` default also applies to organizations that saved
  // the object BEFORE the setting existed (the `??` below would only cover `proposals` itself).
  const proposals = {
    followup_dias: 3,
    avisar_no_whatsapp: true,
    ...(savedProposals ?? { enabled: false, default_valid_days: 15, default_conditions: null }),
  };
  return ok(proposals, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "organizations" });
  if (!authz.ok) return authz.response;
  const isDisabled = await ifModuleDisabled(requestId);
  if (isDisabled) return isDisabled;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });

  // ADMIN CLIENT, not createClient() — RLS on organizations only allows
  // UPDATE by platform_admin;
  const supabase = createAdminClient();
  const { data: existingValue } = await supabase.from("organizations").select("settings").eq("id", authz.org.orgId).single();
  const existingSettings = (existingValue?.settings as Record<string, unknown> | null) ?? {};
  // N2 — shallow merge into stored `proposals` rather than replacing it blindly:
  // the old UI still sends only its usual three fields.
  const currentProposals = (existingSettings.proposals as Record<string, unknown> | null) ?? {};
  const mergedSettings = { ...existingSettings, proposals: { ...currentProposals, ...parsed.data } };

  const { error } = await supabase.from("organizations").update({ settings: mergedSettings }).eq("id", authz.org.orgId);
  if (error) return fail("internal_error", t("Could not save."), 500, { requestId });

  void audit({
    action: "proposals.config_changed", actorUserId: authz.user.id, organizationId: authz.org.orgId,
    resourceType: "organization", resourceId: authz.org.orgId, requestId,
    metadata: { proposals: parsed.data },
  });

  return ok(parsed.data, { requestId });
}
