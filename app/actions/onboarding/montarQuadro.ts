"use server";

/** THE "WHERE IT ORGANIZES" STEP: ask AI for a board and save it. */
import { redirect } from "next/navigation";
import { generateText } from "ai";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildModel, chaveDePlataforma } from "@/lib/ai/runtime/agent";
import { loadCredential } from "@/lib/ai/credentials";
import { slugDeNome } from "@/lib/leads/stage-editing";
import {
  etapasParaGravar,
  normalizarProposta,
  validarProposta,
  type PropostaDeFunil,
} from "@/lib/onboarding/proposta-de-funil";
import { escolherPacotePorTexto, sugerirFunil, type Sugestao } from "@/lib/onboarding/sugerir-funil";
import { requireOnboardingCtx, patchOnboardingState, loadOnboardingState, OnboardingError } from "./_shared";

/** The pipeline the trigger seeded — what the person has before this step. */
export interface QuadroAtual {
  pipelineId: string;
  nome: string;
  colunas: string[];
}

/** The published version of the agent created in the previous step. */
async function loadAgentModel(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<{ provider: string; model: string; apiKey: string } | { erro: string }> {
  const { data: agent } = await admin
    .from("ai_agents")
    .select("published_version_id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .maybeSingle();

  const versionId = agent?.published_version_id as string | null | undefined;
  if (!versionId) {
    // Anyone who skipped training or whose agent stayed a draft for lack of a number
    // arrives without an active agent. That is not an error: use the ready-made board.
    return { erro: "your employee isn't live yet" };
  }

  const { data: version } = await admin
    .from("ai_agent_versions")
    .select("provider, model, credential_id")
    .eq("id", versionId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!version) return { erro: "couldn't find your employee's settings" };

  const provider = String(version.provider ?? "");
  const model = String(version.model ?? "");
  if (!provider || !model) return { erro: "your employee has no model set" };

  // Same order as in production and trial turns: the saved credential wins;
  // otherwise, use the key supplied at installation.
  const credentialId = version.credential_id as string | null;
  if (credentialId) {
    try {
      const cred = await loadCredential(credentialId, orgId);
      return { provider, model, apiKey: cred.apiKey };
    } catch {
      return { erro: "couldn't use the saved key" };
    }
  }

  const installationKey = chaveDePlataforma(provider);
  if (!installationKey) return { erro: `this installation has no ${provider} key` };
  return { provider, model, apiKey: installationKey };
}

async function loadCurrentBoard(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
): Promise<QuadroAtual | null> {
  const { data: pipeline } = await admin
    .from("crm_pipelines")
    .select("id, name")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();
  if (!pipeline) return null;

  const { data: stages } = await admin
    .from("crm_stages")
    .select("name, position")
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipeline.id)
    .eq("is_archived", false)
    .order("position");

  return {
    pipelineId: pipeline.id as string,
    nome: String(pipeline.name ?? ""),
    colunas: (stages ?? []).map((e) => String(e.name ?? "")),
  };
}

export interface DadosDoPasso {
  atual: QuadroAtual | null;
  sugestao: Sugestao;
}

/** What the screen needs to render: the current board and the proposal. */
export async function dadosDoPasso(orgId: string, business: string): Promise<DadosDoPasso> {
  const admin = createAdminClient();
  const current = await loadCurrentBoard(admin, orgId);

  let businessActivity = "";
  try {
    const { state } = await loadOnboardingState(orgId);
    businessActivity = state.welcome?.o_que_faz ?? "";
  } catch {
    businessActivity = "";
  }

  const ctx = { nome: business, oQueFaz: businessActivity };
  const agentModel = await loadAgentModel(admin, orgId);

  if ("erro" in agentModel) {
    return {
      atual: current,
      sugestao: {
        origem: "pacote",
        pacote: escolherPacotePorTexto(`${business} ${businessActivity}`),
        porque: agentModel.erro,
      },
    };
  }

  const suggestion = await sugerirFunil(ctx, async ({ system, prompt }) => {
    const r = await generateText({
      model: buildModel(agentModel.provider, agentModel.apiKey, agentModel.model),
      system,
      prompt,
      // Deliberately low cap: seven lines of JSON. A model that gets verbose
      // hits the cap instead of burning credit for someone who just …
      maxOutputTokens: 900,
    });
    return r.text;
  });

  return { atual: current, sugestao: suggestion };
}

export type ResultadoDoQuadro =
  | { ok: true }
  | {
      ok: false;
      /**
       * In Portuguese, with an explanation — the database function rejects NORMAL
       * product states (a pipeline with a deal, a stage used by a webhook), not …
       */
      erro: string;
    };

/** Saves the board the person approved on screen. */
export async function aplicarQuadro(formData: FormData): Promise<ResultadoDoQuadro> {
  let ctx;
  try {
    ctx = await requireOnboardingCtx();
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, erro: "Your session expired. Sign in again." };
    throw err;
  }

  let rawProposal: unknown;
  try {
    rawProposal = JSON.parse(String(formData.get("quadro") ?? "null"));
  } catch {
    return { ok: false, erro: "Couldn't read the board. Reload the page and try again." };
  }

  // Validate again here: anything submitted by a form is external input,
  // even if it came from here two minutes ago.
  const proposal: PropostaDeFunil = normalizarProposta(
    (rawProposal ?? {}) as { nome?: unknown; etapas?: unknown },
  );
  const verdict = validarProposta(proposal);
  if (!verdict.ok) return { ok: false, erro: verdict.erros.join(" ") };

  const admin = createAdminClient();
  const current = await loadCurrentBoard(admin, ctx.orgId);
  if (!current) return { ok: false, erro: "Couldn't find this company's board." };

  // The pipeline slug cannot collide with another pipeline in the organization
  // (`uniq_crm_pipelines_org_slug`). Exclude this pipeline's own slug from the list:
  const { data: others } = await admin
    .from("crm_pipelines")
    .select("slug")
    .eq("organization_id", ctx.orgId)
    .neq("id", current.pipelineId);
  const slug = slugDeNome(
    proposal.nome,
    (others ?? []).map((p) => String(p.slug ?? "")),
    "funil",
  );

  const { data: response, error } = await admin.rpc("fn_aplicar_quadro_do_onboarding", {
    p_organization_id: ctx.orgId,
    p_pipeline_id: current.pipelineId,
    p_nome: proposal.nome,
    p_slug: slug,
    p_etapas: etapasParaGravar(proposal, slugDeNome).map((e) => ({
      nome: e.nome,
      slug: e.slug,
      position: e.position,
      is_won: e.is_won,
      is_lost: e.is_lost,
      agent_stage_hint: e.agent_stage_hint,
    })),
  });

  if (error) return { ok: false, erro: `Couldn't save the board: ${error.message}` };

  const r = (response ?? {}) as { ok?: boolean; motivo?: string; quantos?: number };
  if (!r.ok) {
    return { ok: false, erro: explainRejection(r.motivo, r.quantos) };
  }

  const source = String(formData.get("origem") ?? "pacote") === "ia" ? "ia" : "pacote";
  try {
    await patchOnboardingState(ctx.orgId, {
      funil: { pipeline_id: current.pipelineId, origem: source, etapas: proposal.etapas.length },
    });
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, erro: "I saved the board, but couldn't record the step. Try continuing again." };
    throw err;
  }

  await audit({
    action: "onboarding.quadro_montado",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType: "crm_pipeline",
    resourceId: current.pipelineId,
    metadata: { origem: source, etapas: proposal.etapas.length, nome: proposal.nome },
  });

  redirect("/onboarding");
}

/** Database function rejections explained for someone who does not know what an FK is. */
function explainRejection(reason: string | undefined, count: number | undefined): string {
  switch (reason) {
    case "funil_com_negocios":
      return (
        `This board already has ${count ?? "alguns"} customer(s) in it, so changing the columns now would leave them with nowhere to go. You can adjust the columns later, in CRM › See everything in CRM › Pipeline stages.`
      );
    case "etapa_em_uso_por_webhook":
      return (
        "One of the current columns is being used by an integration that brings in customers from outside. Changing the board would turn that integration off, so I chose not to touch it — adjust it in CRM › See everything in CRM › Pipeline stages."
      );
    case "funil_nao_encontrado":
      return "Couldn't find this company's board. Reload the page.";
    default:
      return "Couldn't set up the board right now. You can do it later in CRM › See everything in CRM › Pipeline stages.";
  }
}

export async function pularQuadro(): Promise<void> {
  const ctx = await requireOnboardingCtx();
  await patchOnboardingState(ctx.orgId, { funil: { skipped: true } });
  // Skipping is also a decision, and it is what leaves the e-commerce board in place
  // at a clinic:
  await audit({
    action: "onboarding.quadro_pulado",
    actorUserId: ctx.userId,
    organizationId: ctx.orgId,
    resourceType: "organization",
    resourceId: ctx.orgId,
  });
  redirect("/onboarding");
}
