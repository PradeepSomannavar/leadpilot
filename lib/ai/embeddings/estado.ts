
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  EXPLICACAO_DA_ORIGEM,
  FamiliaDaBaseIlegivelError,
  familiaDaBase,
  provedorDaBase,
  resolverChaveDeEmbedding,
  type ProvedorDaBase,
} from "@/lib/ai/embeddings/chave";

export interface EstadoDaChave {
  pode_indexar: boolean;
  origem: string | null;
  explicacao: string | null;
  chave_em_uso: string | null;
  avisos: string[];

  provedor: ProvedorDaBase | null;

  familia_sem_chave: ProvedorDaBase | null;

  pode_trocar_para: ProvedorDaBase | null;
  credenciais_embedding: Array<{
    id: string;
    provider: "openai" | "openrouter" | "google";
    label: string;
    api_key_last4: string | null;
    validated_at: string | null;
    validation_error: string | null;
    is_active: boolean;
  }>;
}

export const AVISO_DA_FAMILIA_ILEGIVEL =
  "I couldn't confirm right now which provider prepares the knowledge base. Reload shortly.";

export async function montarEstadoDaChave(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<EstadoDaChave> {


  let family: ProvedorDaBase | null = null;
  let unreadableFamily = false;
  try {
    family = (await familiaDaBase(organizationId))?.familia ?? null;
  } catch (err) {
    if (!(err instanceof FamiliaDaBaseIlegivelError)) throw err;
    unreadableFamily = true;
  }
  const [key, { data }] = await Promise.all([
    resolverChaveDeEmbedding(organizationId, "embedding_indexar", { familia: family }),
    supabase
      .from("ai_provider_credentials_safe")
      .select("id, provider, label, api_key_last4, validated_at, validation_error, is_active")
      .eq("organization_id", organizationId)
      .in("provider", ["openai", "openrouter", "google"])
      .order("created_at", { ascending: true }),
  ]);
  const credentials = (data ?? []) as EstadoDaChave["credenciais_embedding"];
  const provider = unreadableFamily ? null : (family ?? (key ? provedorDaBase(key) : null));


  const other: ProvedorDaBase | null =
    provider === "openai" ? "google" : provider === "google" ? "openai" : null;
  const canSwitchTo =
    other &&
    (await resolverChaveDeEmbedding(organizationId, "embedding_indexar", { familia: other }))
      ? other
      : null;

  return {
    pode_indexar: key !== null,
    origem: key?.origem ?? null,
    explicacao: key ? EXPLICACAO_DA_ORIGEM[key.origem] : null,
    chave_em_uso: key?.rotulo ?? null,
    avisos: [
      ...(key?.avisos ?? []),
      ...(unreadableFamily ? [AVISO_DA_FAMILIA_ILEGIVEL] : []),
    ],
    provedor: provider,
    familia_sem_chave: family !== null && key === null ? family : null,
    pode_trocar_para: canSwitchTo,
    credenciais_embedding: credentials,
  };
}
