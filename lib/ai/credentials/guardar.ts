
import { audit } from "@/lib/audit";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { SUBSCRIPTION_PROVIDER, type ProviderWithKey } from "@/lib/ai/pontos/provedores";
import { validateProviderKey, type ServiceProvider } from "@/lib/ai/provider-validators";
import type { createAdminClient } from "@/lib/supabase/admin";

export type SaveCredentialResult =
  | { ok: true; id: string; last4: string }
  | {
      ok: false;

      motivo: "cifragem" | "label_em_uso" | "banco" | "assinatura_so_pelo_login";
      detalhe?: string;
    };


export const SUBSCRIPTION_LOGIN_ONLY_MESSAGE =
  "The ChatGPT account isn't registered by pasting a key: it connects through the login button in AI › Credentials.";

export type RotateCredentialResult =
  | { ok: true; id: string; last4: string | null; trocouChave: boolean }
  | {
      ok: false;

      motivo: "cifragem" | "label_em_uso" | "nao_encontrada" | "banco";
      detalhe?: string;
    };

export interface SaveCredentialRequest {
  admin: ReturnType<typeof createAdminClient>;
  orgId: string;
  userId: string;
  provider: ProviderWithKey | ServiceProvider;
  label: string;
  /** Plaintext. Vive só no escopo desta chamada — nunca persistido nem logado. */
  apiKey: string;

  baseUrl?: string;
  requestId?: string;
}


function encryptedColumns(apiKey: string, provider: ProviderWithKey | ServiceProvider) {
  const encrypted = encryptKey(apiKey);
  const last4 = provider === SUBSCRIPTION_PROVIDER ? loginLast4(apiKey) : encrypted.last4;
  return {
    api_key_encrypted: bufToBytea(encrypted.ciphertext),
    api_key_iv: bufToBytea(encrypted.iv),
    api_key_tag: bufToBytea(encrypted.tag),
    api_key_last4: last4,
    last4,
  };
}


function loginLast4(json: string): string {
  try {
    const raw = JSON.parse(json) as Partial<{ access_token: unknown }>;
    if (typeof raw.access_token === "string" && raw.access_token.length > 0) {
      return raw.access_token.slice(-4);
    }
  } catch {
    // Não é o JSON do login — o recorte de baixo responde.
  }
  return json.slice(-4);
}


export async function saveCredential(p: SaveCredentialRequest): Promise<SaveCredentialResult> {
  if (p.provider === SUBSCRIPTION_PROVIDER) return { ok: false, motivo: "assinatura_so_pelo_login" };
  return insertCredential(p);
}

/**
 * O ÚNICO caminho de nascimento da credencial da assinatura: `guardarLoginCodex`
 * (`./login-codex.ts`), depois de o login provar o par de tokens.
 */
export async function saveLoginCredential(
  p: Omit<SaveCredentialRequest, "provider" | "baseUrl">,
): Promise<SaveCredentialResult> {
  return insertCredential({ ...p, provider: SUBSCRIPTION_PROVIDER });
}

async function insertCredential(p: SaveCredentialRequest): Promise<SaveCredentialResult> {
  let encrypted: ReturnType<typeof encryptedColumns>;
  try {
    encrypted = encryptedColumns(p.apiKey, p.provider);
  } catch (err) {

    return { ok: false, motivo: "cifragem", detalhe: err instanceof Error ? err.message : undefined };
  }

  const { data: created, error } = await p.admin
    .from("ai_provider_credentials")
    .insert({
      organization_id: p.orgId,
      provider: p.provider,
      label: p.label,
      api_key_encrypted: encrypted.api_key_encrypted,
      api_key_iv: encrypted.api_key_iv,
      api_key_tag: encrypted.api_key_tag,
      api_key_last4: encrypted.api_key_last4,
      ...(p.baseUrl !== undefined ? { base_url: p.baseUrl } : {}),


      ...(p.provider === SUBSCRIPTION_PROVIDER ? { validated_at: new Date().toISOString() } : {}),
      is_active: true,
      created_by: p.userId,
    })
    .select("id")
    .single();

  if (error || !created) {
    if (error?.code === "23505") return { ok: false, motivo: "label_em_uso" };
    return { ok: false, motivo: "banco", detalhe: error?.message };
  }

  const id = created.id as string;

  await audit({
    action: "ai.credential_created",
    actorUserId: p.userId,
    organizationId: p.orgId,
    resourceType: "ai_provider_credential",
    resourceId: id,
    ...(p.requestId ? { requestId: p.requestId } : {}),
    metadata: { provider: p.provider, label: p.label, last4: encrypted.last4 },
  });



  void validateInBackground(p.admin, id, p.orgId, p.provider, p.apiKey);

  return { ok: true, id, last4: encrypted.last4 };
}


export interface RotateCredentialRequest {
  admin: ReturnType<typeof createAdminClient>;
  orgId: string;

  userId: string | null;
  credentialId: string;
  provider: ProviderWithKey | ServiceProvider;
  /** Presente = trocar a chave. Ausente = manter a atual. Plaintext: nunca logado. */
  apiKey?: string;

  label?: string;

  manterModelos?: boolean;
  requestId?: string;
}

export async function rotateCredential(
  p: RotateCredentialRequest,
): Promise<RotateCredentialResult> {
  const patch: Record<string, unknown> = {};
  let last4: string | null = null;

  if (p.apiKey !== undefined) {
    let encrypted: ReturnType<typeof encryptedColumns>;
    try {
      encrypted = encryptedColumns(p.apiKey, p.provider);
    } catch (err) {
      return { ok: false, motivo: "cifragem", detalhe: err instanceof Error ? err.message : undefined };
    }
    last4 = encrypted.last4;
    patch.api_key_encrypted = encrypted.api_key_encrypted;
    patch.api_key_iv = encrypted.api_key_iv;
    patch.api_key_tag = encrypted.api_key_tag;
    patch.api_key_last4 = encrypted.api_key_last4;
    if (p.provider === SUBSCRIPTION_PROVIDER) {


      patch.validated_at = new Date().toISOString();
      patch.validation_error = null;
      if (!p.manterModelos) patch.models_available = null;
    } else {


      patch.validated_at = null;
      patch.validation_error = null;
      patch.models_available = null;
    }
  }

  if (p.label !== undefined) patch.label = p.label;

  const { data: updated, error } = await p.admin
    .from("ai_provider_credentials")
    .update(patch)
    .eq("id", p.credentialId)
    .eq("organization_id", p.orgId)
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") return { ok: false, motivo: "label_em_uso" };
    return { ok: false, motivo: "banco", detalhe: error.message };
  }
  if (!updated) return { ok: false, motivo: "nao_encontrada" };

  await audit({
    action: "ai.credential_updated",
    actorUserId: p.userId,
    organizationId: p.orgId,
    resourceType: "ai_provider_credential",
    resourceId: p.credentialId,
    ...(p.requestId ? { requestId: p.requestId } : {}),
    // `last4` (não a chave) e o rótulo: a trilha responde "quando girou e para
    // onde", que é a pergunta de auditoria — nunca o segredo.
    metadata: {
      provider: p.provider,
      label: p.label ?? null,
      last4,
      trocou_chave: p.apiKey !== undefined,
    },
  });

  if (p.apiKey !== undefined) {


    void validateInBackground(p.admin, p.credentialId, p.orgId, p.provider, p.apiKey);
  }

  return { ok: true, id: p.credentialId, last4, trocouChave: p.apiKey !== undefined };
}


export async function readCredentialBaseUrl(
  admin: ReturnType<typeof createAdminClient>,
  credentialId: string,
): Promise<string | undefined> {
  const { data, error } = await admin
    .from("ai_provider_credentials")
    .select("base_url")
    .eq("id", credentialId)
    .maybeSingle();
  if (error) return undefined;
  const url = typeof data?.base_url === "string" ? data.base_url.trim() : "";
  return url === "" ? undefined : url;
}

async function validateInBackground(
  admin: ReturnType<typeof createAdminClient>,
  credentialId: string,
  organizationId: string,
  provider: ProviderWithKey | ServiceProvider,
  apiKey: string,
): Promise<void> {


  if (provider === SUBSCRIPTION_PROVIDER) return;
  try {
    // O endereço do provedor personalizado vem DA LINHA gravada, nunca do
    // chamador:
    const baseUrl =
      provider === "custom" ? await readCredentialBaseUrl(admin, credentialId) : undefined;
    const r = await validateProviderKey(provider, apiKey, baseUrl);
    await admin
      .from("ai_provider_credentials")
      .update(
        r.ok
          ? {
              validated_at: new Date().toISOString(),
              validation_error: null,
              models_available: r.models,
            }
          : { validated_at: null, validation_error: r.error, models_available: null },
      )
      .eq("id", credentialId)
      .eq("organization_id", organizationId);
  } catch {
    // Falha de rede na validação não pode derrubar nada: a credencial existe e
    // o campo `validated_at` continua nulo, que é a leitura honesta de "ainda
    // não sei".
  }
}
