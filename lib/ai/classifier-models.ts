/** Modelos que ESTA organização consegue de fato usar como classificador. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { listarModelosDaAssinaturaOuVazio } from "@/lib/ai/catalogo/modelos-da-assinatura";
import { ehProvedorSuportado } from "@/lib/ai/pontos/provedores";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";

/** Um modelo oferecível, já com o provedor que precisa viajar junto dele. */
export interface ClassifierModelOption {
  provider: string;
  model_id: string;
  display_name: string;
  /** O provedor tem credencial por BYOK (`org`) ou pela chave da instalação (`plataforma`). */
  origem: "org" | "plataforma";
}

/** Chaves de plataforma disponíveis, por provedor. */
export interface PlatformKeys {
  anthropic: boolean;
  openai: boolean;
}

export async function listClassifierModels(
  db: SupabaseClient,
  organizationId: string,
  platformKeys: PlatformKeys,
): Promise<ClassifierModelOption[]> {
  const { data: creds, error: credErr } = await db
    .from("ai_provider_credentials")
    .select("provider")
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .not("validated_at", "is", null);
  // Erro aqui NÃO vira lista vazia: sem credencial nenhuma a tela some com o
  // seletor, e o operador conclui que o produto não deixa escolher o modelo …
  if (credErr) throw new Error(`classifier_models_credentials_failed: ${credErr.message}`);

  const origemPorProvider = new Map<string, "org" | "plataforma">();
  for (const c of (creds ?? []) as Array<{ provider: string }>) {
    // Só quem CONVERSA classifica. A chave do Jev (que só decide) entraria na
    // consulta ao catálogo, e uma linha dele em `ai_models` viraria opção de …
    if (ehProvedorSuportado(c.provider)) origemPorProvider.set(c.provider, "org");
  }
  if (platformKeys.anthropic && !origemPorProvider.has("anthropic")) {
    origemPorProvider.set("anthropic", "plataforma");
  }
  if (platformKeys.openai && !origemPorProvider.has("openai")) {
    origemPorProvider.set("openai", "plataforma");
  }
  if (origemPorProvider.size === 0) return [];

  const { data: models, error: modelErr } = await db
    .from("ai_models")
    .select("provider, model_id, display_name, is_default_for_provider, deprecated_at")
    .in("provider", [...origemPorProvider.keys()])
    .is("deprecated_at", null)
    .order("provider", { ascending: true })
    .order("is_default_for_provider", { ascending: false })
    .order("display_name", { ascending: true });
  if (modelErr) throw new Error(`classifier_models_catalog_failed: ${modelErr.message}`);

  const fromCatalog = ((models ?? []) as Array<{ provider: string; model_id: string; display_name: string | null }>).map(
    (m) => ({
      provider: m.provider,
      model_id: m.model_id,
      display_name: m.display_name ?? m.model_id,
      origem: origemPorProvider.get(m.provider) ?? "plataforma",
    }),
  );

  if (!origemPorProvider.has(PROVEDOR_POR_ASSINATURA)) return fromCatalog;
  // Falha na consulta do catálogo SIWC aqui vira lista vazia + log: o
  // classificador sugere o catálogo global, não derruba a sessão de chat.
  const accountModels = await listarModelosDaAssinaturaOuVazio(organizationId);
  return [
    ...fromCatalog,
    ...accountModels.map((m) => ({
      provider: m.provider,
      model_id: m.model_id,
      display_name: m.display_name,
      origem: "org" as const,
    })),
  ];
}
