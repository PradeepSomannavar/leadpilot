import { listSelectableChannels, type SelectableChannel } from "@/lib/channels/selectable";
import { createAdminClient } from "@/lib/supabase/admin";
import { capacidadesPadraoDoOnboarding } from "./capacidades-padrao";
import { escolherModeloDoProvedor } from "./escolher-modelo";
import { chaveDePlataforma } from "@/lib/ai/runtime/agent";
import { publishAgentVersion } from "./publish";
interface OnboardingAgent {
  id: string;
  published_version_id: string | null;
}
/**
 * Shared first-publication recipe. Explicit reconciliation never grants tools or pipeline scope.
 * A pre-existing version is preserved and requires selection/review through the editor.
 */
export type PublishOutcome =
  | { published: true }
  | { published: false; reason: "no_channel" }
  /**
   * Há provedor e modelo, mas nenhuma chave utilizável: nem credencial validada
   * da organização, nem chave da instalação no ambiente. Publicar assim entrega
   * um funcionário que morre em toda mensagem.
   */
  | {
      published: false;
      reason: "sem_chave";
      provider: string;

      chaveEmVerificacao?: string;
    }
  | {
      published: false;
      reason: "no_model";
      provider: string;

      motivo: "catalogo_vazio" | "nenhum_com_ferramentas";
    }
  | { published: false; reason: "failed"; message: string };


function installationProvider(settings: unknown): string {
  const llm = (settings as { llm?: unknown } | null)?.llm;
  const provider = (llm as { provider?: unknown } | null | undefined)?.provider;
  return typeof provider === "string" && provider.trim() !== "" ? provider : "anthropic";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}


export async function publishFirstVersion(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  agent: OnboardingAgent,
  systemPrompt: string,
  userId: string,
  selection?: { channelId: string; provider: string; model: string; credentialId: string | null },
): Promise<PublishOutcome> {


  if (agent.published_version_id) return { published: true };



  let channels: SelectableChannel[];
  try {
    channels = await listSelectableChannels(admin, orgId);
  } catch (err) {
    return { published: false, reason: "failed", message: errorMessage(err) };
  }
  const channel = selection ? channels.find((c) => c.id === selection.channelId) : channels[0];
  if (!channel) return { published: false, reason: "no_channel" };



  const { data: org, error: orgErr } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (orgErr) return { published: false, reason: "failed", message: orgErr.message };



  const provider = selection?.provider ?? installationProvider(org?.settings);


  let credentialId: string | null = selection ? selection.credentialId : null;

  let keyUnderVerification: string | undefined;

  if (!selection) {
    const { data: providerCredential } = await admin
      .from("ai_provider_credentials")
      .select("id")
      .eq("organization_id", orgId)
      .eq("provider", provider)
      .eq("is_active", true)
      // `validated_at` não nulo é exigência de `loadCredential`, não capricho:
      // uma credencial que o provedor ainda não confirmou não é utilizável no
      // turno — publicar com ela entrega um agente que erra em toda mensagem.
      .not("validated_at", "is", null)
      .limit(1)
      .maybeSingle();

    credentialId = (providerCredential?.id as string | undefined) ?? null;

    if (!credentialId && !chaveDePlataforma(provider)) {


      const { data: pending } = await admin
        .from("ai_provider_credentials")
        .select("provider")
        .eq("organization_id", orgId)
        .eq("provider", provider)
        .eq("is_active", true)
        .is("validated_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (pending?.provider) keyUnderVerification = pending.provider as string;
    }
  }




  const { data: models } = await admin
    .from("ai_models")
    .select(
      "model_id, is_default_for_provider, supports_tools, input_price_per_million_cents, output_price_per_million_cents",
    )
    .eq("provider", provider)
    .is("deprecated_at", null);

  const choice = escolherModeloDoProvedor(
    (models ?? []) as Parameters<typeof escolherModeloDoProvedor>[0],
  );
  if (!choice.escolhido) {
    return { published: false, reason: "no_model", provider, motivo: choice.motivo };
  }
  const modelId = selection?.model ?? choice.modelId;
  if (selection && !(models ?? []).some((m) => m.model_id === modelId && m.supports_tools))
    return { published: false, reason: "failed", message: "model_not_found" };



  const { data: pipeline } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();
  const pipelineIds = !selection && pipeline?.id ? [pipeline.id as string] : [];


  if (!credentialId && !chaveDePlataforma(provider)) {
    return {
      published: false,
      reason: "sem_chave",
      provider,
      ...(keyUnderVerification ? { chaveEmVerificacao: keyUnderVerification } : {}),
    };
  }

  const { data: version, error: versionErr } = await admin
    .from("ai_agent_versions")
    .insert({
      organization_id: orgId,
      agent_id: agent.id,
      version_number: 1,
      provisioning_origin: selection ? "legacy_reconciliation" : "onboarding",
      system_prompt: systemPrompt,

      provider,
      model: modelId,


      credential_id: credentialId,
      tool_ids: selection ? [] : capacidadesPadraoDoOnboarding(),
      pipeline_ids: pipelineIds,
      channel_session_id: channel.id,
      status: "draft",
      created_by: userId,
    })
    .select("id")
    .single();

  let versionId = version?.id;
  if (!versionId && versionErr?.code === "23505") {
    const { data: existing, error } = await admin
      .from("ai_agent_versions")
      .select("id,provisioning_origin,status")
      .eq("organization_id", orgId)
      .eq("agent_id", agent.id)
      .order("version_number");
    if (error) return { published: false, reason: "failed", message: error.message };
    const own = existing?.length === 1 ? existing[0] : null;
    if (own?.provisioning_origin === (selection ? "legacy_reconciliation" : "onboarding"))
      versionId = own.id;
  }
  if (!versionId)
    return {
      published: false,
      reason: "failed",
      message:
        versionErr?.code === "23505"
          ? "existing_version_requires_review"
          : (versionErr?.message ?? "version_insert_failed"),
    };
  const { data: current } = await admin
    .from("ai_agents")
    .select("published_version_id")
    .eq("organization_id", orgId)
    .eq("id", agent.id)
    .maybeSingle();
  if (current?.published_version_id === versionId) return { published: true };

  const published = await publishAgentVersion(admin, {
    orgId,
    agentId: agent.id,
    versionId,
    expectedProvenance: selection ? "legacy_reconciliation" : "onboarding",
  });
  if (!published.ok) {
    const { data: latest } = await admin
      .from("ai_agents")
      .select("published_version_id")
      .eq("organization_id", orgId)
      .eq("id", agent.id)
      .maybeSingle();
    if (latest?.published_version_id === versionId) return { published: true };
    return { published: false, reason: "failed", message: published.message };
  }

  return { published: true };
}
