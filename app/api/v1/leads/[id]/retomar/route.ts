import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/leads/[id]/retomar ? resume a lost deal as a NEW DEAL (issue #1538).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { retomarLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { retomarLeadSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportWriteDenied = await requireSupportWrite();
  if (supportWriteDenied) return supportWriteDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  const supabase = await createClient();
  // spec 13 §4: writing is agent+ (viewer is read-only) — the SAME rule as drag-and-drop
  // that this route replaces when resuming is the chosen path.
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;

  const handlerCtx: HandlerCtx = {
    organization_id: authz.org.orgId,
    actor: { type: "user", id: authz.user.id },
    requestId,
    idioma: authz.user.idioma,
  };

  try {
    const input = await validateRequest(retomarLeadSchema, req);

    // No separate `audit()` here: creation IS ALREADY audited as `lead.created`
    // by `createLeadHandler`, with the actor from ctx.
    const lead = await retomarLeadHandler(supabase, handlerCtx, leadId, {
      stage_id: input.stage_id,
    });

    return ok({ lead }, { requestId, status: 201 });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }
}
