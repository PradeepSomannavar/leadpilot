
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;


export const INVISIBLE_NAME_CHARACTERS = INVISIBLE;

/** Teto em caracteres (code points) — o limite usual de nome de arquivo. */
export const MAX_FILENAME_LENGTH = 255;

export function cleanFilename(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = Array.from(raw.replace(INVISIBLE, "").trim())
    .slice(0, MAX_FILENAME_LENGTH)
    .join("")
    .trim();
  return name ? name : null;
}


export const METADATA_NAME_KEY = "media_filename" as const;


export function originalMessageFilename(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  return cleanFilename(
    (metadata as Record<string, unknown>)[METADATA_NAME_KEY],
  );
}


export function outboundAttachmentName(
  original: unknown,
  storagePath: string,
): string | undefined {
  return cleanFilename(original) ?? (storagePath.split("/").pop() || undefined);
}
