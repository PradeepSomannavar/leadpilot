import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/followup-flows/:id/publish — validates the draft_graph
 * (validateFlowForPublish, Task 2.2) and, if valid, publishes atomically via …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadReferencedStages } from "@/lib/followup/stages-referenced";
import { loadReferencedTemplates } from "@/lib/followup/templates-referenced";
import { triggerConfigSchema, type FollowupFlowSurface } from "@/lib/followup/api-schemas";
import { isModuleEnabled } from "@/lib/installation/modules";
import {
  anyChannelRequiresTemplateOutsideWindow,
  nextGraphNodes,
  validateFlowForPublish,
  type PublishScript,
} from "@/lib/followup/validate-publish";
import { publishFollowupFlowVersion } from "@/lib/followup/publish";
import type { FlowGraph } from "@/lib/followup/graph-schema";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RouteCtx = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) {
    return fail("invalid_request", "invalid id.", 400, { requestId });
  }

  const authz = await requireRole("manager", { requestId, resource: "followup_flows" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const admin = createAdminClient();
  const { data: pointer, error: fetchErr } = await admin
    .from("followup_flow_pointers")
    .select("id, draft_graph, trigger_config, surface")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!pointer) return fail("not_found", t("Flow not found."), 404, { requestId });

  // Service script: only exists with the module on (same response as
  // whoever lacks the door), and only starts with a trigger word or the router — never …
  const surface = (pointer.surface ?? "followup") as FollowupFlowSurface;
  if (surface === "atendimento") {
    if (!(await isModuleEnabled(admin, "fluxos_atendimento"))) {
      return fail("not_found", t("Flow not found."), 404, { requestId });
    }
    const kind = (pointer.trigger_config as { kind?: string } | null)?.kind ?? "manual";
    if (kind !== "manual") {
      return fail(
        "trigger_kind_not_implemented",
        t("The support script starts with a trigger word or the router, not a follow-up trigger."),
        422,
        { requestId },
      );
    }
  }

  // ⚠️ ALLOWLIST, NOT DENYLIST — and the difference isn't style.
  const KINDS_COM_MOTOR = new Set(["manual", "webhook", "silence", "stage_change", "case_opened", "appointment_no_show", "inbound_after_silence", "lead_created"]);
  const trigger = (pointer.trigger_config ?? { kind: "manual" }) as {
    kind?: string;
    params?: { stage_id?: string };
  };
  const triggerKind = trigger.kind ?? "manual";
  if (!KINDS_COM_MOTOR.has(triggerKind)) {
    return fail(
      "trigger_kind_not_implemented",
      `The «${triggerKind}» trigger isn't available — use Pipeline stage, Silence or Manual.`,
      422,
      { requestId },
    );
  }

  // ⚠️ A STAGE THAT NO LONGER EXISTS IS A DEAD FLOW THAT LOOKS ALIVE. The trigger matches
  // the event's `to_stage_id` against this `stage_id`:
  if (triggerKind === "stage_change") {
    const stageId = trigger.params?.stage_id;
    if (!stageId || !UUID_RX.test(stageId)) {
      return fail(
        "trigger_stage_missing",
        t("Choose the pipeline stage that triggers this flow before publishing."),
        422,
        { requestId },
      );
    }
    const { data: stage, error: stageErr } = await admin
      .from("crm_stages")
      .select("id, name, is_archived")
      .eq("id", stageId)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (stageErr) return fail("internal_error", stageErr.message, 500, { requestId });
    if (!stage) {
      return fail(
        "trigger_stage_not_found",
        t("The stage chosen for the trigger no longer exists in this pipeline — choose another one."),
        422,
        { requestId },
      );
    }
    if (stage.is_archived) {
      return fail(
        "trigger_stage_archived",
        `The «${stage.name}» stage is archived and would never receive a deal — choose an active stage.`,
        422,
        { requestId },
      );
    }
  }

  if (!pointer.draft_graph) {
    return fail("validation_failed", t("Flow has no draft ready to publish."), 422, {
      requestId,
      details: {
        errors: [
          {
            node_id: null,
            code: "no_trigger",
            message: t("draft_graph missing — build the flow before publishing."),
          },
        ],
      },
    });
  }

  const graph = pointer.draft_graph as unknown as FlowGraph;
  // The stage rule stores the `stage_id`, and only the database says whether the stage exists and
  // is active — without this read, a rule that never fires would publish silently.
  const citedStages = await loadReferencedStages(admin, activeOrg.orgId, graph.nodes);
  if (!citedStages.ok) return fail("internal_error", citedStages.mensagem, 500, { requestId });
  // The engine throws on every send when the step's template doesn't exist in THIS org
  // (flow imported from another account, or deleted template) — follow-up to #3056.
  const citedTemplates = await loadReferencedTemplates(admin, activeOrg.orgId, graph.nodes);
  if (!citedTemplates.ok) return fail("internal_error", citedTemplates.mensagem, 500, { requestId });
  // Service script: where the OTHER active service scripts chain to — to refuse the
  // publication that would close an A → B → A cycle (review of #1573).
  let script: PublishScript | undefined;
  if (surface === "atendimento") {
    const { data: activeFlows, error: activeFlowsError } = await admin
      .from("followup_flow_pointers")
      .select("id, name, active_version_id")
      .eq("organization_id", activeOrg.orgId)
      .eq("surface", "atendimento")
      .eq("status", "active")
      .neq("id", id);
    if (activeFlowsError) return fail("internal_error", activeFlowsError.message, 500, { requestId });
    const activeVersionIds = (activeFlows ?? []).flatMap((r) => (r.active_version_id ? [r.active_version_id as string] : []));
    const graphs = new Map<string, unknown>();
    if (activeVersionIds.length > 0) {
      const { data: vs, error: vsErr } = await admin
        .from("followup_flow_versions")
        .select("id, graph")
        .eq("organization_id", activeOrg.orgId)
        .in("id", activeVersionIds);
      if (vsErr) return fail("internal_error", vsErr.message, 500, { requestId });
      for (const v of vs ?? []) graphs.set(v.id as string, v.graph);
    }
    script = {
      pointerId: id,
      encadeamentos: new Map(
        (activeFlows ?? []).map((r) => [
          r.id as string,
          { nome: r.name as string, proximos: nextGraphNodes(graphs.get(r.active_version_id as string)) },
        ]),
      ),
    };
  }
  // The AI-message fallback only exists for a channel that REQUIRES an approved template
  // outside the window:
  const { data: connections, error: connectionsError } = await admin
    .from("channel_sessions")
    .select("provider")
    .eq("organization_id", activeOrg.orgId)
    .is("archived_at", null);
  if (connectionsError) return fail("internal_error", connectionsError.message, 500, { requestId });
  const requiresApprovedTemplateOutsideWindow = anyChannelRequiresTemplateOutsideWindow(
    (connections ?? []).map((c) => c.provider as string | null),
  );
  // The trigger only feeds the WARNINGS (`avisosDoGatilho`): no refusal
  // depends on it, and a `trigger_config` that doesn't parse can't block the …
  const triggerParse = triggerConfigSchema.safeParse(pointer.trigger_config);
  const validation = validateFlowForPublish(graph, {
    etapas: citedStages.etapas,
    surface,
    roteiro: script,
    exigeModeloForaDaJanela: requiresApprovedTemplateOutsideWindow,
    modelos: citedTemplates.modelos,
    ...(triggerParse.success ? { trigger: triggerParse.data } : {}),
  });
  if (!validation.ok) {
    return fail("validation_failed", t("Flow failed publish validation."), 422, {
      requestId,
      // `t()` degrades to Portuguese when the sentence has no translation.
      details: { errors: validation.errors.map((e) => ({ ...e, message: t(e.message) })) },
    });
  }

  const result = await publishFollowupFlowVersion(admin, {
    orgId: activeOrg.orgId,
    pointerId: id,
    graph,
    createdBy: user.id,
  });
  if (!result.ok) {
    if (result.code === "pointer_not_found") {
      return fail("not_found", t("Flow not found."), 404, { requestId });
    }
    return fail("internal_error", result.message, 500, { requestId });
  }

  const { data: updatedPointer, error: reloadErr } = await admin
    .from("followup_flow_pointers")
    .select("id, status, active_version_id, updated_at")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .single();
  if (reloadErr || !updatedPointer) {
    return fail("internal_error", reloadErr?.message ?? "followup_flow_reload_failed", 500, {
      requestId,
    });
  }

  void audit({
    action: "followup_flow.published",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "followup_flow_pointer",
    resourceId: id,
    requestId,
    metadata: { version_id: result.version_id },
  });

  // The warnings travel with the success. Publishing is the moment the person is
  // looking, and a warning saved for later is a warning nobody reads.
  return ok(
    { ...updatedPointer, avisos: validation.warnings ?? [] },
    { requestId },
  );
}
