import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/followup-flows/from-model — installs a ready-made template from the
 * catalog (`lib/followup/modelos/`) as a DRAFT flow of the active organization.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { instalarModeloSchema, triggerConfigSchema } from "@/lib/followup/api-schemas";
import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { validateFlowForPublish } from "@/lib/followup/validate-publish";
import { modeloPorId } from "@/lib/followup/modelos";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "followup_flows",
    role: "manager",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  const { organizationId, actor, apiTokenId, supabase } = authz;

  const cap = await tetoDeEscritaDoToken(authz, "followup_flows", requestId);
  if (cap) return cap;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = instalarModeloSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const template = modeloPorId(parsed.data.model_id);
  if (!template) {
    return fail("not_found", t("This template no longer exists."), 404, { requestId });
  }

  // The stage is checked HERE, with someone on screen — and not only at publish.
  if (template.pedeEtapa) {
    if (!parsed.data.stage_id) {
      return fail(
        "trigger_stage_missing",
        t("Choose the pipeline stage that triggers this flow."),
        422,
        { requestId },
      );
    }
    const { data: stage, error: stageError } = await supabase
      .from("crm_stages")
      .select("id, name, is_archived")
      .eq("id", parsed.data.stage_id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (stageError) return fail("internal_error", stageError.message, 500, { requestId });
    if (!stage) {
      return fail(
        "trigger_stage_not_found",
        t("The chosen stage doesn't exist in this pipeline — choose another."),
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

  const trigger = triggerConfigSchema.safeParse(template.gatilho({ stageId: parsed.data.stage_id }));
  const graph = flowGraphSchema.safeParse(template.grafo);
  // Without connection context: the catalog template must be publishable in
  // ANY organization, including one with a 24h-window channel.
  const publicavel = graph.success ? validateFlowForPublish(graph.data) : null;
  if (!trigger.success || !graph.success || (publicavel && !publicavel.ok)) {
    return fail(
      "internal_error",
      `modelo_invalido: ${template.id}`,
      500,
      { requestId },
    );
  }

  const name = parsed.data.name ?? template.nome;
  const { data: created, error: insErr } = await supabase
    .from("followup_flow_pointers")
    .insert({
      organization_id: organizationId,
      name: name,
      draft_graph: graph.data,
      trigger_config: trigger.data,
      handoff_policy: template.handoffPolicy,
    })
    .select("*")
    .single();

  if (insErr || !created) {
    // Installing twice is a common mistake (the person doesn't see the flow in the list and
    // clicks again).
    if (insErr?.code === "23505") {
      return fail(
        "conflict",
        `You already have a flow named «${name}». Open that one or install it with another name.`,
        409,
        { requestId },
      );
    }
    return fail("internal_error", insErr?.message ?? "followup_flow_insert_failed", 500, {
      requestId,
    });
  }

  void audit({
    action: "followup_flow.created",
    actorUserId: actor.type === "user" ? actor.id : null,
    actorApiTokenId: apiTokenId ?? null,
    organizationId,
    resourceType: "followup_flow_pointer",
    resourceId: created.id,
    requestId,
    metadata: { name: name, model_id: template.id, trigger_kind: trigger.data.kind },
  });

  return ok(created, { requestId, status: 201 });
}