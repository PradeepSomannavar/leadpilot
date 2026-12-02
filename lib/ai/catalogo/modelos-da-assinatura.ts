import { createAdminClient } from "@/lib/supabase/admin";
import { lerLoginCodexRenovandoSeProxima } from "@/lib/ai/credenciais/login-codex";
import { OPENAI_MODELS_ENDPOINT } from "@/lib/agent-engine/edge/llm/providers";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";

export interface ModeloDaAssinatura {
  provider: typeof PROVEDOR_POR_ASSINATURA;
  model_id: string;
  display_name: string;
  description: null;
  context_window: null;
  input_price_per_million_cents: null;
  output_price_per_million_cents: null;
  supports_tools: boolean;
  supports_vision: boolean;
  is_default_for_provider: false;
  deprecated_at: null;
}


export class FalhaAoListarModelosDaAssinatura extends Error {
  readonly motivo: string;
  readonly status: number | null;

  constructor(reason: string, options?: { status?: number; cause?: unknown }) {
    super(`listing the subscription's models failed: ${reason}`, { cause: options?.cause });
    this.name = "FalhaAoListarModelosDaAssinatura";
    this.motivo = reason;
    this.status = options?.status ?? null;
  }
}


export async function listarModelosDaAssinatura(orgId: string): Promise<ModeloDaAssinatura[] | null> {
  const admin = createAdminClient();
  const tokens = await lerLoginCodexRenovandoSeProxima({ admin, orgId });
  if (!tokens) return null;

  let response: Response;
  try {
    response = await fetch(OPENAI_MODELS_ENDPOINT, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
      cache: "no-store",
    });
  } catch (cause) {


    throw new FalhaAoListarModelosDaAssinatura("sem_resposta_da_api_de_modelos", { cause });
  }
  if (!response.ok) {


    throw new FalhaAoListarModelosDaAssinatura(`http_${response.status}`, { status: response.status });
  }

  const body: unknown = await response.json().catch(() => null);

  if (!body || typeof body !== "object" || !("models" in body) || !Array.isArray(body.models)) {
    throw new FalhaAoListarModelosDaAssinatura("formato_de_resposta_desconhecido");
  }
  const rows: unknown[] = body.models;
  const models = rows.flatMap((row: unknown): ModeloDaAssinatura[] => {
    if (!row || typeof row !== "object") return [];
    const model = row as { slug?: unknown; id?: unknown; display_name?: unknown; visibility?: unknown };
    const modelId = typeof model.slug === "string" ? model.slug : typeof model.id === "string" ? model.id : null;
    if (!modelId || model.visibility !== "list") return [];
    return [{
      provider: PROVEDOR_POR_ASSINATURA,
      model_id: modelId,
      display_name: typeof model.display_name === "string" ? model.display_name : modelId,
      description: null,
      context_window: null,
      input_price_per_million_cents: null,
      output_price_per_million_cents: null,


      supports_tools: true,
      supports_vision: true,
      is_default_for_provider: false,
      deprecated_at: null,
    }];
  });


  const { data: credential } = await admin
    .from("ai_provider_credentials")
    .select("id")
    .eq("organization_id", orgId)
    .eq("provider", PROVEDOR_POR_ASSINATURA)
    .eq("is_active", true)
    .maybeSingle();
  if (credential?.id) {
    await admin
      .from("ai_provider_credentials")
      .update({ models_available: models.map((model) => model.model_id) })
      .eq("id", credential.id)
      .eq("organization_id", orgId);
  }
  return models;
}


export async function listarModelosDaAssinaturaOuVazio(orgId: string): Promise<ModeloDaAssinatura[]> {
  try {
    return (await listarModelosDaAssinatura(orgId)) ?? [];
  } catch (error) {
    console.warn(
      "modelos-da-assinatura: listagem falhou",
      error instanceof FalhaAoListarModelosDaAssinatura ? error.motivo : error,
    );
    return [];
  }
}
