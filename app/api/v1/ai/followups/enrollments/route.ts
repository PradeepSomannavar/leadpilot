import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/ai/followups/enrollments — lists the active org's enrollments
 * (any member), optional filters `?status=` and `?contact_id=` (uuid). …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { verifyOwnership, ownershipResponse } from "@/lib/portfolio/ownership";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { createFollowupEnrollmentSchema } from "@/lib/followup/api-schemas";
import { ENROLLMENT_LIST_COLUMNS, enrollFollowupFlow } from "@/lib/followup/enroll";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const ENROLLMENT_STATUSES = [
  "active",
  "waiting_reply",
  "paused_handoff",
  "paused_manual",
  "coletando",
  "completed",
  "cancelled",
  "dead",
];

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "followup_enrollments" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const status = req.nextUrl.searchParams.get("status");
  if (status !== null && !ENROLLMENT_STATUSES.includes(status)) {
    return fail("invalid_request", t("Invalid status."), 400, { requestId });
  }
  // The contact slice is server-side: the follow-up route of the conversation
  // panel (#3178) reads only the open contact, instead of downloading the whole org and …
  const contactId = req.nextUrl.searchParams.get("contact_id");
  if (contactId !== null && !z.string().uuid().safeParse(contactId).success) {
    return fail("invalid_request", t("Invalid contact_id."), 400, { requestId });
  }

  const supabase = await createClient();
  let query = supabase
    .from("followup_enrollments")
    .select(ENROLLMENT_LIST_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .order("updated_at", { ascending: false });
  if (status !== null) query = query.eq("status", status);
  if (contactId !== null) query = query.eq("contact_id", contactId);

  const { data, error } = await query;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  // #3746 — the capability the SCREEN reads, answered by the server with the POST
  // rule. It's only computed when the screen asked for a contact:
  let meta: { pode_inscrever: boolean } | undefined;
  if (contactId) {
    try {
      meta = {
        pode_inscrever: (
          await verifyOwnership({
            acao: "follow_up",
            db: createAdminClient(),
            organizationId: activeOrg.orgId,
            atorId: authz.user.id,
            papel: activeOrg.role,
            contactId,
          })
        ).pode,
      };
    } catch {
      // Without reading the rule the screen hides the button; the POST remains the
      // real guard. A list without `meta` is better than no list.
      meta = undefined;
    }
  }

  return ok(data ?? [], { requestId, meta });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Role floor: `agent`+. Who can enroll THIS contact is the ownership
  // rule below — the role alone doesn't separate "my customer" from "someone else's …
  const authz = await requireRole("agent", { requestId, resource: "followup_enrollments" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = createFollowupEnrollmentSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  // #3746 — OWNERSHIP, server-side. The payload's conversation is the scope:
  const admin = createAdminClient();
  const ownership = await verifyOwnership({
    acao: "follow_up",
    db: admin,
    organizationId: activeOrg.orgId,
    atorId: user.id,
    papel: activeOrg.role,
    contactId: parsed.data.contact_id,
    conversaId: parsed.data.conversation_id ?? null,
  });
  if (!ownership.pode) return ownershipResponse(ownership, { traduzir: t, requestId });

  const result = await enrollFollowupFlow(admin, {
    organizationId: activeOrg.orgId,
    pointerId: parsed.data.pointer_id,
    contactId: parsed.data.contact_id,
    agentId: parsed.data.agent_id,
    actorUserId: user.id,
    requestId,
  });

  if (!result.ok) {
    return fail(result.code, result.message, result.status, { requestId });
  }
  return ok(result.enrollment, { requestId, status: 201 });
}
