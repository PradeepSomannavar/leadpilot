
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  SOURCE_EXPLANATION,
  UnreadableKnowledgeBaseFamilyError,
  knowledgeBaseFamily,
  knowledgeBaseProvider,
  resolveEmbeddingKey,
  type KnowledgeBaseProvider,
} from "@/lib/ai/embeddings/chave";

export interface KeyState {
  pode_indexar: boolean;
  origem: string | null;
  explicacao: string | null;
  chave_em_uso: string | null;
  avisos: string[];

  provedor: KnowledgeBaseProvider | null;

  familia_sem_chave: KnowledgeBaseProvider | null;

  pode_trocar_para: KnowledgeBaseProvider | null;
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

export const UNREADABLE_FAMILY_NOTICE =
  "I couldn't confirm right now which provider prepares the knowledge base. Reload shortly.";

export async function buildKeyState(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<KeyState> {


  let family: KnowledgeBaseProvider | null = null;
  let unreadableFamily = false;
  try {
    family = (await knowledgeBaseFamily(organizationId))?.familia ?? null;
  } catch (err) {
    if (!(err instanceof UnreadableKnowledgeBaseFamilyError)) throw err;
    unreadableFamily = true;
  }
  const [key, { data }] = await Promise.all([
    resolveEmbeddingKey(organizationId, "embedding_indexar", { familia: family }),
    supabase
      .from("ai_provider_credentials_safe")
      .select("id, provider, label, api_key_last4, validated_at, validation_error, is_active")
      .eq("organization_id", organizationId)
      .in("provider", ["openai", "openrouter", "google"])
      .order("created_at", { ascending: true }),
  ]);
  const credentials = (data ?? []) as KeyState["credenciais_embedding"];
  const provider = unreadableFamily ? null : (family ?? (key ? knowledgeBaseProvider(key) : null));


  const other: KnowledgeBaseProvider | null =
    provider === "openai" ? "google" : provider === "google" ? "openai" : null;
  const canSwitchTo =
    other &&
    (await resolveEmbeddingKey(organizationId, "embedding_indexar", { familia: other }))
      ? other
      : null;

  return {
    pode_indexar: key !== null,
    origem: key?.origem ?? null,
    explicacao: key ? SOURCE_EXPLANATION[key.origem] : null,
    chave_em_uso: key?.rotulo ?? null,
    avisos: [
      ...(key?.avisos ?? []),
      ...(unreadableFamily ? [UNREADABLE_FAMILY_NOTICE] : []),
    ],
    provedor: provider,
    familia_sem_chave: family !== null && key === null ? family : null,
    pode_trocar_para: canSwitchTo,
    credenciais_embedding: credentials,
  };
}
