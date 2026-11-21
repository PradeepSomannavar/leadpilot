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

/** A LISTAGEM FALHOU — E A FALHA AGORA TEM FACE (#2602). */
export class FalhaAoListarModelosDaAssinatura extends Error {
  readonly motivo: string;
  readonly status: number | null;

  constructor(motivo: string, opcoes?: { status?: number; cause?: unknown }) {
    super(`listing the subscription's models failed: ${motivo}`, { cause: opcoes?.cause });
    this.name = "FalhaAoListarModelosDaAssinatura";
    this.motivo = motivo;
    this.status = opcoes?.status ?? null;
  }
}

/** Busca os modelos que a conta ChatGPT autorizou a listar, sempre no tenant atual. */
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
    // Sem resposta não há o que interpretar — e voltar `null` daqui fazia a
    // rota acusar a conta conectada. Erro visível, espelho intocado.
    throw new FalhaAoListarModelosDaAssinatura("sem_resposta_da_api_de_modelos", { cause });
  }
  if (!response.ok) {
    // Erros HTTP precisam continuar visíveis; não podem virar "Conecte a
    // assinatura" em silêncio.
    throw new FalhaAoListarModelosDaAssinatura(`http_${response.status}`, { status: response.status });
  }

  const body: unknown = await response.json().catch(() => null);
  // Um 200 em formato que não conhecemos não é "a conta não tem modelos":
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
      // O endpoint autenticado só lista modelos liberados para uso de chat; a
      // assinatura os executa pelo mesmo runtime OpenAI com tool calling.
      supports_tools: true,
      supports_vision: true,
      is_default_for_provider: false,
      deprecated_at: null,
    }];
  });

  // Espelho por organização para a validação SQL de publicação dos agentes.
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

/**
 * A MESMA listagem para os call sites onde ela ALIMENTA uma tela, não decide
 * uma ação:
 */
export async function listarModelosDaAssinaturaOuVazio(orgId: string): Promise<ModeloDaAssinatura[]> {
  try {
    return (await listarModelosDaAssinatura(orgId)) ?? [];
  } catch (erro) {
    console.warn(
      "modelos-da-assinatura: listagem falhou",
      erro instanceof FalhaAoListarModelosDaAssinatura ? erro.motivo : erro,
    );
    return [];
  }
}
