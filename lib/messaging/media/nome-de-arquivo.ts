
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;


export const INVISIVEIS_DO_NOME = INVISIBLE;

/** Teto em caracteres (code points) — o limite usual de nome de arquivo. */
export const NOME_DE_ARQUIVO_MAX = 255;

export function nomeDeArquivoLimpo(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = Array.from(raw.replace(INVISIBLE, "").trim())
    .slice(0, NOME_DE_ARQUIVO_MAX)
    .join("")
    .trim();
  return name ? name : null;
}


export const CHAVE_DO_NOME_NA_METADATA = "media_filename" as const;


export function nomeOriginalDaMensagem(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  return nomeDeArquivoLimpo(
    (metadata as Record<string, unknown>)[CHAVE_DO_NOME_NA_METADATA],
  );
}


export function nomeDoAnexoParaEnviar(
  original: unknown,
  storagePath: string,
): string | undefined {
  return nomeDeArquivoLimpo(original) ?? (storagePath.split("/").pop() || undefined);
}
