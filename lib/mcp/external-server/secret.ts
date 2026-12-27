import { bufToBytea, byteaToBuffer, decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";

export interface EncryptedSecret {
  mcp_externo_chave_encrypted: string;
  mcp_externo_chave_iv: string;
  mcp_externo_chave_tag: string;
  mcp_externo_chave_last4: string;
}


export type SecretColumns = Partial<EncryptedSecret> | null | undefined;

export function encryptExternalMcpKey(key: string): EncryptedSecret {
  const encrypted = encryptKey(key);
  return {
    mcp_externo_chave_encrypted: bufToBytea(encrypted.ciphertext),
    mcp_externo_chave_iv: bufToBytea(encrypted.iv),
    mcp_externo_chave_tag: bufToBytea(encrypted.tag),
    mcp_externo_chave_last4: encrypted.last4,
  };
}

export function decryptExternalMcpKey(columns: SecretColumns): string | null {
  const { mcp_externo_chave_encrypted: mcp_external_key_encrypted, mcp_externo_chave_iv: mcp_external_key_iv, mcp_externo_chave_tag: mcp_external_key_tag } =
    columns ?? {};
  if (
    typeof mcp_external_key_encrypted !== "string" ||
    typeof mcp_external_key_iv !== "string" ||
    typeof mcp_external_key_tag !== "string"
  ) {
    return null;
  }
  try {
    return decryptKey({
      ciphertext: byteaToBuffer(mcp_external_key_encrypted),
      iv: byteaToBuffer(mcp_external_key_iv),
      tag: byteaToBuffer(mcp_external_key_tag),
    });
  } catch {
    return null;
  }
}


export const DELETED_SECRET = {
  mcp_externo_chave_encrypted: null,
  mcp_externo_chave_iv: null,
  mcp_externo_chave_tag: null,
  mcp_externo_chave_last4: null,
} as const;
