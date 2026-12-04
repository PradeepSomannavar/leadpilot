/** A CHAVE do servidor MCP externo cifrada — o miolo, sem HTTP (#2147, item 3). */
import { bufToBytea, byteaToBuffer, decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";

/**
 * As colunas cifradas no formato que o PostgREST devolve/lê (`\xHEX` para
 * `bytea`). Mesma divisão de `colunasCifradas`, em `lib/ai/credenciais/guardar.ts`.
 */
export interface SegredoCifrado {
  mcp_externo_chave_encrypted: string;
  mcp_externo_chave_iv: string;
  mcp_externo_chave_tag: string;
  mcp_externo_chave_last4: string;
}


export type ColunasDoSegredo = Partial<SegredoCifrado> | null | undefined;

/** Plaintext → colunas cifradas. A chave nunca é gravada em claro. */
export function cifrarChaveMcpExterno(key: string): SegredoCifrado {
  const encrypted = encryptKey(key);
  return {
    mcp_externo_chave_encrypted: bufToBytea(encrypted.ciphertext),
    mcp_externo_chave_iv: bufToBytea(encrypted.iv),
    mcp_externo_chave_tag: bufToBytea(encrypted.tag),
    mcp_externo_chave_last4: encrypted.last4,
  };
}

/**
 * Colunas → plaintext, ou `null` quando não há chave gravada / a cifra não
 * abre (chave de instalação trocada, coluna corrompida).
 */
export function abrirChaveMcpExterno(columns: ColunasDoSegredo): string | null {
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


export const SEGREDO_APAGADO = {
  mcp_externo_chave_encrypted: null,
  mcp_externo_chave_iv: null,
  mcp_externo_chave_tag: null,
  mcp_externo_chave_last4: null,
} as const;
