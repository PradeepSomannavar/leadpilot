import { createAdminClient } from "@/lib/supabase/admin";
import { readCodexLoginRenewingIfDue } from "@/lib/ai/credentials/login-codex";
import { OPENAI_MODELS_ENDPOINT } from "@/lib/agent-engine/edge/llm/providers";
import { SUBSCRIPTION_PROVIDER } from "@/lib/ai/pontos/provedores";

export interface SubscriptionModel {
  provider: typeof SUBSCRIPTION_PROVIDER;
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


export class SubscriptionModelListError extends Error {
  readonly motivo: string;
  readonly status: number | null;

  constructor(reason: string, options?: { status?: number; cause?: unknown }) {
    super(`listing the subscription's models failed: ${reason}`, { cause: options?.cause });
    this.name = "FalhaAoListarModelosDaAssinatura";
    this.motivo = reason;
    this.status = options?.status ?? null;
  }
}


export async function listSubscriptionModels(orgId: string): Promise<SubscriptionModel[] | null> {
  const admin = createAdminClient();
  const tokens = await readCodexLoginRenewingIfDue({ admin, orgId });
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


    throw new SubscriptionModelListError("sem_resposta_da_api_de_modelos", { cause });
  }
  if (!response.ok) {


    throw new SubscriptionModelListError(`http_${response.status}`, { status: response.status });
  }

  const body: unknown = await response.json().catch(() => null);

  if (!body || typeof body !== "object" || !("models" in body) || !Array.isArray(body.models)) {
    throw new SubscriptionModelListError("formato_de_resposta_desconhecido");
  }
  const rows: unknown[] = body.models;
  const models = rows.flatMap((row: unknown): SubscriptionModel[] => {
    if (!row || typeof row !== "object") return [];
    const model = row as { slug?: unknown; id?: unknown; display_name?: unknown; visibility?: unknown };
    const modelId = typeof model.slug === "string" ? model.slug : typeof model.id === "string" ? model.id : null;
    if (!modelId || model.visibility !== "list") return [];
    return [{
      provider: SUBSCRIPTION_PROVIDER,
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
    .eq("provider", SUBSCRIPTION_PROVIDER)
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


export async function listSubscriptionModelsOrEmpty(orgId: string): Promise<SubscriptionModel[]> {
  try {
    return (await listSubscriptionModels(orgId)) ?? [];
  } catch (error) {
    console.warn(
      "modelos-da-assinatura: listagem falhou",
      error instanceof SubscriptionModelListError ? error.motivo : error,
    );
    return [];
  }
}
