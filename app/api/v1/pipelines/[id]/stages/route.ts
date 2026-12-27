import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/pipelines/[id]/stages — creates a stage at the end of the pipeline. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { rejectionResponse } from "@/lib/api/rejection";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createStage } from "@/lib/leads/stage-operations";
import { anexaFluxos, loadFlowsByStage } from "@/lib/followup/stage-flows";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

// `.max(80)`: the name is a board column header, not a paragraph. The database
// has no limit, but the UI breaks well before that.
const bodySchema = z
  .object({
    name: z.string().min(1).max(80),
    expected_duration_hours: z.number().int().min(1).max(8760).nullable().optional(),
  })
  .strict();

/** GET — the pipeline's active stages, in board order. */
export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "pipeline_stages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_stages")
    // Read the cooling window, close probability, and team notice alongside the
    // other settings. Anyone choosing a stage also needs to know how long
    // each one takes, the probability set by the manager, and whether it
    // opens a notice in Central. Without these fields, the pipeline settings
    // screen shows empty values immediately after saving (issue #2999).
    .select(
      "id, name, position, is_won, is_lost, expected_duration_hours, win_probability, notify_in_inbox",
    )
    .eq("organization_id", authz.org.orgId)
    .eq("pipeline_id", id)
    .eq("is_archived", false)
    .order("position", { ascending: true });
  if (error) return fail("internal_error", t("Failed to list stages."), 500, { requestId });

  // #3603 — read-only list of flows triggered when entering this stage.
  let flows: Awaited<ReturnType<typeof loadFlowsByStage>> | null = null;
  try {
    flows = await loadFlowsByStage(supabase, authz.org.orgId);
  } catch {
    flows = null;
  }

  // W3-04: DB stores the field as `notify_in_inbox`; the API contract keeps
  // the Portuguese key (`avisar_na_central`) that clients already consume.
  const stages = (data ?? []).map(({ notify_in_inbox, ...stage }) => ({
    ...stage,
    avisar_na_central: notify_in_inbox === true,
  }));

  return ok(anexaFluxos(stages, flows), { requestId });
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_stages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { id: pipelineId } = await ctx.params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return fail("invalid_request", t("Body is not valid JSON."), 400, { requestId });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return fail("unprocessable_entity", t("Give the stage a name — it's what appears at the top of the column."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const supabase = await createClient();
  try {
    const { funil: pipeline } = await createStage(
      {
        supabase,
        organizationId: authz.org.orgId,
        actor: { type: "user", id: authz.user.id, role: authz.org.role },
        requestId,
      },
      {
        pipelineId,
        nome: parsed.data.name,
        // Include this only when requested; the current behavior is to omit the key.
        ...(parsed.data.expected_duration_hours !== undefined
          ? { expected_duration_hours: parsed.data.expected_duration_hours }
          : {}),
      },
    );
    return ok(pipeline, { status: 201, requestId });
  } catch (err) {
    return rejectionResponse(err, requestId);
  }
}
