
import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { createAdminClient } from "@/lib/supabase/admin";

import { PROVEDOR_POR_ASSINATURA, type ProvedorComChave } from "@/lib/ai/pontos/provedores";

export interface LoadedCredential {
  apiKey: string;
  provider: ProvedorComChave;
  label: string;

  baseUrl: string | null;
}

export class CredentialUnavailableError extends Error {
  constructor(public readonly reason:
    | "not_found"
    | "inactive"
    | "not_validated"
    | "wrong_org"
    | "decrypt_failed",
  message: string,
  ) {
    super(message);
    this.name = "CredentialUnavailableError";
  }
}

interface CredentialRow {
  id: string;
  organization_id: string;
  provider: ProvedorComChave;
  label: string;
  api_key_encrypted: unknown;
  api_key_iv: unknown;
  api_key_tag: unknown;
  is_active: boolean;
  validated_at: string | null;
}


export async function loadCredential(
  id: string,
  organizationId: string,
): Promise<LoadedCredential> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ai_provider_credentials")
    .select(
      "id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, is_active, validated_at",
    )
    .eq("id", id)
    .maybeSingle<CredentialRow>();

  if (error) {
    throw new CredentialUnavailableError("not_found", `query_error: ${error.message}`);
  }
  if (!data) {
    throw new CredentialUnavailableError("not_found", "credential not found");
  }
  if (data.organization_id !== organizationId) {
    throw new CredentialUnavailableError("wrong_org", "credential belongs to another org");
  }
  if (!data.is_active) {
    throw new CredentialUnavailableError("inactive", "credential desativada");
  }
  // O RAMO DO LOGIN POR ASSINATURA (#1672, item 9): esta linha guarda um PAR
  // DE TOKENOS, não uma chave de API.
  if (data.provider === PROVEDOR_POR_ASSINATURA) {
    throw new CredentialUnavailableError(
      "not_found",
      "subscription login credential: outside the generic key path",
    );
  }
  if (!data.validated_at) {
    throw new CredentialUnavailableError(
      "not_validated",
      "credential not yet validated with the provider",
    );
  }

  let apiKey: string;
  try {
    apiKey = decryptKey({
      ciphertext: byteaToBuffer(data.api_key_encrypted),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
  } catch (err) {
    throw new CredentialUnavailableError(
      "decrypt_failed",
      err instanceof Error ? err.message : "decrypt_failed",
    );
  }

  let baseUrl: string | null = null;
  if (data.provider === "custom") {
    const { data: address } = await admin
      .from("ai_provider_credentials")
      .select("base_url")
      .eq("id", id)
      .eq("organization_id", organizationId)
      .maybeSingle();


    baseUrl = typeof address?.base_url === "string" ? address.base_url : null;
  }

  return { apiKey, provider: data.provider, label: data.label, baseUrl };
}
