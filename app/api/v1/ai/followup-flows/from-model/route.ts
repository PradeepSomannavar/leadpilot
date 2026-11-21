import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/followup-flows/from-model — instala um modelo pronto do
 * catálogo (`lib/followup/modelos/`) como fluxo RASCUNHO da organização ativa.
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
  const t = (texto: string) => traduzir(texto, authz.idioma ?? "en");
  const { organizationId, actor, apiTokenId, supabase } = authz;

  const teto = await tetoDeEscritaDoToken(authz, "followup_flows", requestId);
  if (teto) return teto;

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

  const modelo = modeloPorId(parsed.data.model_id);
  if (!modelo) {
    return fail("not_found", t("This template no longer exists."), 404, { requestId });
  }

  // A etapa é conferida AQUI, com alguém na tela — e não só no publish.
  if (modelo.pedeEtapa) {
    if (!parsed.data.stage_id) {
      return fail(
        "trigger_stage_missing",
        t("Choose the pipeline stage that triggers this flow."),
        422,
        { requestId },
      );
    }
    const { data: etapa, error: etapaErr } = await supabase
      .from("crm_stages")
      .select("id, name, is_archived")
      .eq("id", parsed.data.stage_id)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (etapaErr) return fail("internal_error", etapaErr.message, 500, { requestId });
    if (!etapa) {
      return fail(
        "trigger_stage_not_found",
        t("The chosen stage doesn't exist in this pipeline — choose another."),
        422,
        { requestId },
      );
    }
    if (etapa.is_archived) {
      return fail(
        "trigger_stage_archived",
        `The «${etapa.name}» stage is archived and would never receive a deal — choose an active stage.`,
        422,
        { requestId },
      );
    }
  }

  const gatilho = triggerConfigSchema.safeParse(modelo.gatilho({ stageId: parsed.data.stage_id }));
  const grafo = flowGraphSchema.safeParse(modelo.grafo);
  // Sem contexto de conexão: o modelo do catálogo tem de ser publicável em
  // QUALQUER organização, inclusive a que tem canal com janela de 24 h.
  const publicavel = grafo.success ? validateFlowForPublish(grafo.data) : null;
  if (!gatilho.success || !grafo.success || (publicavel && !publicavel.ok)) {
    return fail(
      "internal_error",
      `modelo_invalido: ${modelo.id}`,
      500,
      { requestId },
    );
  }

  const nome = parsed.data.name ?? modelo.nome;
  const { data: criado, error: insErr } = await supabase
    .from("followup_flow_pointers")
    .insert({
      organization_id: organizationId,
      name: nome,
      draft_graph: grafo.data,
      trigger_config: gatilho.data,
      handoff_policy: modelo.handoffPolicy,
    })
    .select("*")
    .single();

  if (insErr || !criado) {
    // Instalar duas vezes é engano comum (a pessoa não vê o fluxo na lista e
    // clica de novo).
    if (insErr?.code === "23505") {
      return fail(
        "conflict",
        `You already have a flow named «${nome}». Open that one or install it with another name.`,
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
    resourceId: criado.id,
    requestId,
    metadata: { name: nome, model_id: modelo.id, trigger_kind: gatilho.data.kind },
  });

  return ok(criado, { requestId, status: 201 });
}