import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** UNDO CONTACT OPT-OUT — the override provided for by rule W-02. */
export async function POST(_req: NextRequest, ctx: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid contact."), 422, { requestId });
  }

  const admin = createAdminClient();
  // Admin client bypasses RLS: the organization filter is CODE-ENFORCED and
  // mandatory (CLAUDE.md, anti-pattern 10).
  const { data, error } = await admin
    .from("contacts")
    .update({ is_blocked: false, blocked_reason: null, blocked_at: null })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select("id, display_name, phone_number, is_blocked, blocked_reason, blocked_at")
    .maybeSingle();

  if (error) {
    return fail("internal_error", t("Couldn't unblock the contact."), 500, { requestId });
  }
  if (!data) return fail("not_found", t("Contact not found."), 404, { requestId });

  // Mirrors the block record (`lib/channels/pos-entrada.ts`): same
  // `resourceType`, same `contact_id` in metadata.
  await audit({
    action: "contact.unblocked",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "contact",
    resourceId: id,
    requestId,
    metadata: { contact_id: id, origem: "tela_do_contato" },
  });

  return ok(data, { requestId });
}
