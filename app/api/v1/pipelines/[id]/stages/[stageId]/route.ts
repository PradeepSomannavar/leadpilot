import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH/DELETE /api/v1/pipelines/[id]/stages/[stageId] — rename a stage,
 * mark it won/lost, reorder it, or archive it.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { rejectionResponse } from "@/lib/api/rejection";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { archiveStage, updateStage } from "@/lib/leads/stage-operations";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string; stageId: string }>;
}

/**
 * `depois_de` identifies the neighbor on the LEFT (`null` = first column),
 * not a numeric position:
 */
const bodySchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    is_won: z.boolean().optional(),
    is_lost: z.boolean().optional(),
    depois_de: z.string().min(1).nullable().optional(),
    /** Stage win probability, 0–100 (migration 0426). */
    win_probability: z.number().int().min(0).max(100).nullable().optional(),
    /** A deal entering this stage opens a notice in the inbox. */
    notify_in_inbox: z.boolean().optional(),
    avisar_na_central: z.boolean().optional(),
    /**
     * The stage's cooling window in HOURS — the
     * `crm_stages.expected_duration_hours` column that Radar already reads.
     */
    expected_duration_hours: z.number().int().min(1).max(8760).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to change." });

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_stages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { id: pipelineId, stageId } = await ctx.params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail("invalid_request", t("Body is not valid JSON."), 400, { requestId });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return fail("unprocessable_entity", t("I didn't understand what to change in this stage."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const supabase = await createClient();
  try {
    const { funil: pipeline } = await updateStage(
      {
        supabase,
        organizationId: authz.org.orgId,
        actor: { type: "user", id: authz.user.id, role: authz.org.role },
        requestId,
      },
      { pipelineId, stageId, pedido: parsed.data },
    );
    return ok(pipeline, { requestId });
  } catch (err) {
    return rejectionResponse(err, requestId);
  }
}

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_stages" });
  if (!authz.ok) return authz.response;

  const { id: pipelineId, stageId } = await ctx.params;
  const destinationId = req.nextUrl.searchParams.get("destino");

  const supabase = await createClient();
  try {
    const { funil: pipeline } = await archiveStage(
      {
        supabase,
        organizationId: authz.org.orgId,
        actor: { type: "user", id: authz.user.id, role: authz.org.role },
        requestId,
      },
      { pipelineId, stageId, destinoId: destinationId },
    );
    return ok(pipeline, { requestId });
  } catch (err) {
    return rejectionResponse(err, requestId);
  }
}
