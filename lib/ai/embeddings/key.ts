
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { OPENROUTER_BASE_URL } from "@/lib/ai/gateway";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";


export type EmbeddingPoint = "embedding_indexar" | "embedding_consultar";


export const EMBEDDING_MODEL = "openai/text-embedding-3-small";
export const GOOGLE_EMBEDDING_MODEL = "google/gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 1536;


export type KnowledgeBaseProvider = "openai" | "google";


export function embeddingModel(provider: EmbeddingKey["provedor"]): string {
  return provider === "google" ? GOOGLE_EMBEDDING_MODEL : EMBEDDING_MODEL;
}

export function knowledgeBaseProvider(key: Pick<EmbeddingKey, "provedor">): KnowledgeBaseProvider {
  return key.provedor === "google" ? "google" : "openai";
}

export interface KnowledgeBaseFamily {
  familia: KnowledgeBaseProvider;

  origem: "escolha" | "indice";
}


export class UnreadableKnowledgeBaseFamilyError extends Error {
  readonly code = "familia_da_base_ilegivel";
  constructor(
    readonly organizationId: string,
    reason: string,
  ) {
    super(`Couldn't read which provider the knowledge base is prepared with: ${reason}`);
    this.name = "FamiliaDaBaseIlegivelError";
  }
}


export async function knowledgeBaseFamily(organizationId: string): Promise<KnowledgeBaseFamily | null> {
  const admin = createAdminClient();
  const { data: org, error: orgError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (orgError) throw new UnreadableKnowledgeBaseFamilyError(organizationId, orgError.message);
  const stored = (org as { settings?: { base_de_conhecimento?: { familia?: unknown } } } | null)
    ?.settings?.base_de_conhecimento?.familia;
  if (stored === "openai" || stored === "google") return { familia: stored, origem: "escolha" };

  const { data: version, error: versionError } = await admin
    .from("ai_knowledge_versions")
    .select("embedding_model")
    .eq("organization_id", organizationId)
    .eq("is_active", true)
    .not("embedding_model", "is", null)
    .order("activated_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (versionError) throw new UnreadableKnowledgeBaseFamilyError(organizationId, versionError.message);
  const model = (version as { embedding_model?: unknown } | null)?.embedding_model;
  if (typeof model !== "string") return null;
  return {
    familia: model === GOOGLE_EMBEDDING_MODEL ? "google" : "openai",
    origem: "indice",
  };
}

const FAMILY_NAME: Record<KnowledgeBaseProvider, string> = { openai: "OpenAI", google: "Google" };

export type KeySource =
  | "binding_do_ponto"
  | "credencial_da_organizacao"
  | "gateway_da_instalacao"
  | "chave_da_instalacao";

export const SOURCE_EXPLANATION: Record<KeySource, string> = {
  binding_do_ponto: "Chosen by you in the Providers panel.",
  credencial_da_organizacao: "Using an organization key registered in Credentials.",
  gateway_da_instalacao: "Using the AI gateway configured in this installation.",
  chave_da_instalacao: "Using the key that came with the installation.",
};

export interface EmbeddingKey {
  /** Plaintext. Vive só no escopo de quem chamou — nunca logada nem persistida. */
  apiKey: string | null;

  baseUrl: string | null;
  provedor: "openai" | "openrouter" | "gateway" | "google";

  viaGateway: boolean;
  origem: KeySource;

  rotulo: string | null;

  avisos: string[];
}


export async function resolveEmbeddingKey(
  organizationId: string,
  point: EmbeddingPoint = "embedding_indexar",
  options: { familia?: KnowledgeBaseProvider | null } = {},
): Promise<EmbeddingKey | null> {
  const warnings: string[] = [];
  const family =
    options.familia !== undefined
      ? options.familia
      : ((await knowledgeBaseFamily(organizationId))?.familia ?? null);


  const binding = await readEmbeddingBinding(point, organizationId);
  if (binding?.credential_id) {
    const credential = await decryptCredential(binding.credential_id, organizationId);
    if (credential && family !== null && knowledgeBaseProvider(credential) !== family) {
      warnings.push(
        `The Providers panel points a key at this point that the knowledge base doesn't use: the base is prepared with ${FAMILY_NAME[family]}. To change it, switch the provider on the Knowledge screen.`,
      );
    } else if (credential) {
      if (binding.model_id && !/embed/i.test(binding.model_id)) {


        warnings.push(
          `The panel points "${binding.model_id}" at this point, but the embedding model is fixed (${embeddingModel(credential.provedor)}) — changing it would require reindexing all the material at once.`,
        );
      }
      return {
        apiKey: credential.apiKey,
        baseUrl:
          credential.provedor === "google"
            ? null
            : (binding.base_url ??
              (credential.provedor === "openrouter" ? OPENROUTER_BASE_URL : null)),
        provedor: credential.provedor,
        viaGateway: false,
        origem: "binding_do_ponto",
        rotulo: credential.rotulo,
        avisos: warnings,
      };
    } else {
      warnings.push(
        "The key chosen in the Providers panel for this point isn't usable (disabled, deleted, or not yet validated). Continuing with the next available key.",
      );
    }
  }

  const fromOrganization = (
    credential: NonNullable<Awaited<ReturnType<typeof organizationCredential>>>,
  ): EmbeddingKey => {
    if (credential.quantas > 1) {
      warnings.push(
        `This organization has ${credential.quantas} ${credential.provedor} keys saved and none chosen for the knowledge base. Using "${credential.rotulo}" — deactivate the extra ones in Credentials so you don't depend on the order.`,
      );
    }
    return {
      apiKey: credential.apiKey,
      baseUrl: credential.provedor === "openrouter" ? OPENROUTER_BASE_URL : null,
      provedor: credential.provedor,
      viaGateway: false,
      origem: "credencial_da_organizacao",
      rotulo: credential.rotulo,
      avisos: warnings,
    };
  };

  if (family !== "google") {

    const orgOpenAi = await organizationCredential(organizationId, "openai");
    if (orgOpenAi) return fromOrganization(orgOpenAi);


    if (env.AI_GATEWAY_API_KEY) {
      return {
        apiKey: null,
        baseUrl: env.AI_GATEWAY_BASE_URL || null,
        provedor: "gateway",
        viaGateway: true,
        origem: "gateway_da_instalacao",
        rotulo: null,
        avisos: warnings,
      };
    }


    if (env.OPENAI_API_KEY) {
      return {
        apiKey: env.OPENAI_API_KEY,
        baseUrl: null,
        provedor: "openai",
        viaGateway: false,
        origem: "chave_da_instalacao",
        rotulo: null,
        avisos: warnings,
      };
    }



    const orgOpenRouter = await organizationCredential(organizationId, "openrouter");
    if (orgOpenRouter) return fromOrganization(orgOpenRouter);


    if (env.OPENROUTER_API_KEY) {
      return {
        apiKey: env.OPENROUTER_API_KEY,
        baseUrl: OPENROUTER_BASE_URL,
        provedor: "openrouter",
        viaGateway: false,
        origem: "chave_da_instalacao",
        rotulo: null,
        avisos: warnings,
      };
    }
  }


  if (family !== "openai") {
    const orgGoogle = await organizationCredential(organizationId, "google");
    if (orgGoogle) return fromOrganization(orgGoogle);
  }

  return null;
}


export async function hasEmbeddingKey(organizationId: string): Promise<boolean> {
  try {
    return (await resolveEmbeddingKey(organizationId)) !== null;
  } catch (err) {
    if (!(err instanceof UnreadableKnowledgeBaseFamilyError)) throw err;


    return (
      (await resolveEmbeddingKey(organizationId, "embedding_indexar", { familia: null })) !==
      null
    );
  }
}


type CredentialProvider = "openai" | "openrouter" | "google";

function isCredentialProvider(p: unknown): p is CredentialProvider {
  return p === "openai" || p === "openrouter" || p === "google";
}

// Leitura do banco — admin client, filtro de organização SEMPRE programático
// (o service role bypassa RLS; CLAUDE.md, anti-pattern 10).

interface BindingRow {
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
}

async function readEmbeddingBinding(
  point: EmbeddingPoint,
  organizationId: string,
): Promise<BindingRow | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("ai_purpose_bindings")
      .select("credential_id, model_id, base_url")
      .eq("organization_id", organizationId)
      .eq("purpose", point)
      .eq("is_enabled", true)
      .maybeSingle();
    return (data as BindingRow | null) ?? null;
  } catch (err) {


    logger.warn("[embedding] não consegui ler o binding do ponto", {
      organization_id: organizationId,
      purpose: point,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

async function decryptCredential(
  credentialId: string,
  organizationId: string,
): Promise<{ apiKey: string; rotulo: string; provedor: CredentialProvider } | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("ai_provider_credentials")
      .select("provider, label, api_key_encrypted, api_key_iv, api_key_tag")
      .eq("id", credentialId)
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .maybeSingle();
    if (!data || !isCredentialProvider(data.provider)) return null;
    return {
      apiKey: decryptKey({
        ciphertext: byteaToBuffer(data.api_key_encrypted),
        iv: byteaToBuffer(data.api_key_iv),
        tag: byteaToBuffer(data.api_key_tag),
      }),
      rotulo: String((data as { label?: string }).label ?? ""),
      provedor: data.provider,
    };
  } catch {


    return null;
  }
}


async function organizationCredential(
  organizationId: string,
  provider: CredentialProvider,
): Promise<{
  apiKey: string;
  rotulo: string;
  quantas: number;
  provedor: CredentialProvider;
} | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("ai_provider_credentials")
      .select("id, label, api_key_encrypted, api_key_iv, api_key_tag")
      .eq("organization_id", organizationId)
      .eq("provider", provider)
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .order("created_at", { ascending: true });

    const rows = (data ?? []) as Array<{
      id: string;
      label: string;
      api_key_encrypted: unknown;
      api_key_iv: unknown;
      api_key_tag: unknown;
    }>;
    const first = rows[0];
    if (!first) return null;

    return {
      apiKey: decryptKey({
        ciphertext: byteaToBuffer(first.api_key_encrypted),
        iv: byteaToBuffer(first.api_key_iv),
        tag: byteaToBuffer(first.api_key_tag),
      }),
      rotulo: first.label,
      quantas: rows.length,
      provedor: provider,
    };
  } catch {
    return null;
  }
}
