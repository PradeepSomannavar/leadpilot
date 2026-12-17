/**
 * Cifra de segredo de terceiro em TRÊS colunas (`<p>_encrypted`, `<p>_iv`,
 * `<p>_tag`) — a forma de `segredo.ts`, generalizada por prefixo para as …
 */
import { bufToBytea, byteaToBuffer, decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";

export type EncryptedColumns<P extends string> = {
  [K in `${P}_encrypted` | `${P}_iv` | `${P}_tag`]: string;
};


export function encrypt<P extends string>(prefix: P, secret: string): EncryptedColumns<P> {
  const c = encryptKey(secret);
  return {
    [`${prefix}_encrypted`]: bufToBytea(c.ciphertext),
    [`${prefix}_iv`]: bufToBytea(c.iv),
    [`${prefix}_tag`]: bufToBytea(c.tag),
  } as EncryptedColumns<P>;
}

/** O `last4` de um segredo — a única parte que a tela pode ver. */
export function last4(secret: string): string {
  return secret.slice(-4);
}

/** As três colunas em `NULL` — apagar, nunca gravar string vazia em `bytea`. */
export function clearedSecretColumns<P extends string>(prefix: P): { [K in keyof EncryptedColumns<P>]: null } {
  return {
    [`${prefix}_encrypted`]: null,
    [`${prefix}_iv`]: null,
    [`${prefix}_tag`]: null,
  } as { [K in keyof EncryptedColumns<P>]: null };
}

/** Colunas → plaintext, ou `null`. NUNCA lança. */
export function decrypt(prefix: string, row: Record<string, unknown> | null | undefined): string | null {
  if (!row) return null;
  const ciphertext = row[`${prefix}_encrypted`];
  const iv = row[`${prefix}_iv`];
  const tag = row[`${prefix}_tag`];
  if (ciphertext == null || iv == null || tag == null) return null;
  try {
    return decryptKey({
      ciphertext: byteaToBuffer(ciphertext),
      iv: byteaToBuffer(iv),
      tag: byteaToBuffer(tag),
    });
  } catch {
    return null;
  }
}
