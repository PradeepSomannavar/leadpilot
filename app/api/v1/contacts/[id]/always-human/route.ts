import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { z } from "zod";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** "ALWAYS HUMAN SUPPORT" CONTACT — mark and unmark (issue 2379). */
export async function POST(_req: NextRequest, ctx: Context): Promise<Response> {
  // The effect guard intentionally lives INSIDE each handler:
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  return toggle(_req, ctx, true);
}

export async function DELETE(_req: NextRequest, ctx: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  return toggle(_req, ctx, false);
}

async function toggle(_req: NextRequest, ctx: Context, enable: boolean): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("manager", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  if (!z.uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid contact."), 422, { requestId });
  }

  const orgId = authz.org.orgId;
  const admin = createAdminClient();
  // Admin client bypasses RLS: the organization filter is CODE-ENFORCED and
  // mandatory (CLAUDE.md, anti-pattern 10).
  const { data: contact, error: readError } = await admin
    .from("contacts")
    .select("id, display_name, ai_opt_out")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (readError) {
    return fail("internal_error", t("Could not change the human-support mark."), 500, {
      requestId,
    });
  }
  if (!contact) return fail("not_found", t("Contact not found."), 404, { requestId });

  const alreadyEnabled = (contact as { ai_opt_out?: boolean }).ai_opt_out === true;
  // Idempotent for the FLAG (same rule as personal contacts): repeating the action does not
  // create another audit row, but the UPDATE runs again — it is the guarantee …
  const values = enable ? { ai_opt_out: true, force_human: true } : { ai_opt_out: false };

  const { data: updated, error: updateError } = await admin
    .from("contacts")
    .update(values)
    .eq("organization_id", orgId)
    .eq("id", id)
    .select("id, display_name, ai_opt_out")
    .maybeSingle();
  if (updateError || !updated) {
    return fail("internal_error", t("Could not change the human-support mark."), 500, {
      requestId,
    });
  }

  if (alreadyEnabled === enable) {
    return ok({ data: updated }, { requestId });
  }

  await audit({
    action: enable ? "contacts.always_human_marked" : "contacts.always_human_unmarked",
    actorUserId: authz.user.id,
    actorApiTokenId: null,
    organizationId: orgId,
    resourceType: "contact",
    resourceId: id,
    requestId,
    // No name: the audit is append-only and is not reached by anonymization (LGPD) —
    // `contact_id` already identifies it (same rule as personal contacts).
    metadata: { contact_id: id, origem: "tela_do_contato" },
  });

  return ok({ data: updated }, { requestId });
}
