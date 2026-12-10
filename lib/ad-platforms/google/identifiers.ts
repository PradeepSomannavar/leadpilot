import { z } from "zod";

const identifier = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9._~-]+$/);
export const googleIdentifiersSchema = z
  .object({
    gclid: identifier.optional(),
    gbraid: identifier.optional(),
    wbraid: identifier.optional(),
  })
  .refine((v) => Boolean(v.gclid || v.gbraid || v.wbraid));

export type GoogleIdentifiers = z.infer<typeof googleIdentifiersSchema>;

/** Nunca converte um identificador iOS em gclid nem aceita macros não resolvidas. */
export function readGoogleIdentifiers(value: unknown): GoogleIdentifiers | null {
  const read = googleIdentifiersSchema.safeParse(value);
  return read.success ? read.data : null;
}


export function uploadIdentifier(ids: GoogleIdentifiers): GoogleIdentifiers {
  if (ids.gclid) return { gclid: ids.gclid };
  if (ids.gbraid) return { gbraid: ids.gbraid };
  return { wbraid: ids.wbraid };
}
