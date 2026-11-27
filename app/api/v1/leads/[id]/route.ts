import { requireSupportWrite } from "@/lib/impersonate/support";
/** PATCH /api/v1/leads/[id] — updates a lead (handler in ../_handler.ts). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { ocultarProvaMetaNaResposta } from "@/lib/leads/prova-meta-lead-submitted";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { updateLeadSchema, validateRequest } from "@/lib/schemas";

import { updateLeadHandler } from "../_handler";

export const dynamic = "force-dynamic";

/** GET /api/v1/leads/[id] — the deal as the database has it NOW (#4151). */
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_leads")
    .select("*")
    // Same organization filter as the lead page: RLS sees all the user's
    // organizations, and without this an id from another org could read a row
    // the active screen shouldn't show.
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    // Database detail goes in the log, correlated by `requestId`; the caller
    // gets the generic message.
    logger.error("[leads/get] leitura do negócio falhou", {
      lead_id: id,
      organization_id: authz.org.orgId,
      error: error.message,
      requestId,
    });
    return fail("internal_error", t("Internal error. Try again in a moment."), 500, { requestId });
  }
  if (!data) return fail("resource_not_found", t("Deal not found."), 404, { requestId });
  // Same projection as sibling routes (board, move, clone, `_handler`).
  return ok(ocultarProvaMetaNaResposta(data as Record<string, unknown>), { requestId });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  // spec 13 §4: writing is agent+ (viewer is read-only).
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "crm_leads",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const { supabase, organizationId, actor, idioma } = authz;

  const ceilingExceeded = await tetoDeEscritaDoToken(authz, "leads", requestId);
  if (ceilingExceeded) return ceilingExceeded;

  let input;
  try {
    input = await validateRequest(updateLeadSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  try {
    const updated = await updateLeadHandler(
      supabase,
      {
        organization_id: organizationId,
        actor,
        requestId,
        idioma,
      },
      leadId,
      input,
    );
    return ok(updated, { requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }
}
