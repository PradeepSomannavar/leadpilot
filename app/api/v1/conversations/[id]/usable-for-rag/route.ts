import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/[id]/usable-for-rag */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { validateRequest } from "@/lib/schemas/_validate";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ enabled: z.boolean() });

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  let input;
  try {
    input = await validateRequest(bodySchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  const supabase = await createClient();

  // Read prev value first to put it in the audit payload (best-effort).
  const { data: prevRow } = await supabase
    .from("conversations")
    .select("usable_for_rag")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();

  const prev = (prevRow as { usable_for_rag: boolean } | null)?.usable_for_rag ?? null;

  const nowIso = new Date().toISOString();
  const update = input.enabled
    ? {
        usable_for_rag: true,
        usable_for_rag_marked_at: nowIso,
        usable_for_rag_marked_by: authUser.id,
        rag_review_status: null,
      }
    : {
        usable_for_rag: false,
        usable_for_rag_marked_at: null,
        usable_for_rag_marked_by: null,
        rag_review_status: null,
      };

  const { data, error } = await supabase
    .from("conversations")
    .update(update)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .select("id, usable_for_rag")
    .maybeSingle();

  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }
  if (!data) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }

  // The org comes from the session (requireRole), never the body; the function
  // checks the conversation belongs to it before deleting.
  let removedCount: number | undefined;
  if (!input.enabled) {
    const { data: removed, error: chunksError } = await createAdminClient().rpc(
      "fn_conversation_removes_rag_chunks",
      { p_org: activeOrg.orgId, p_conversation: id },
    );
    if (chunksError) {
      return fail("internal_error", chunksError.message, 500, { requestId });
    }
    removedCount = (removed as number | null) ?? 0;
  }

  await audit({
    action: "conversation.usable_for_rag_toggled",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "conversation",
    resourceId: id,
    metadata: {
      conversation_id: id,
      enabled: input.enabled,
      prev,
      ...(removedCount === undefined ? {} : { trechos_removidos: removedCount }),
    },
    requestId,
  });

  return ok(
    removedCount === undefined ? data : { ...data, trechos_removidos: removedCount },
    { requestId },
  );
}
