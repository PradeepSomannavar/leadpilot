

import { z } from "zod";

import { isValidHex, normalizeHex } from "./rampa";


export const CURRENT_FORMAT = 1;


export const CURRENT_ALGORITHM = 1;


export const SEED_ROLES = ["accent", "marca"] as const;
export type SeedRole = (typeof SEED_ROLES)[number];

export function isKnownRole(role: string): role is SeedRole {
  return (SEED_ROLES as readonly string[]).includes(role);
}

export const SEED_PATH = "semente_hex";

export const brandingColorSchema = z
  .object({
    format: z.number().int().min(1),
    algo: z.number().int().min(1),
    semente_hex: z
      .string()



      .refine(isValidHex, { message: "semente_hex isn't a color hex" }),
    papel_da_semente: z.string().min(1).default("accent"),
  })
  .catchall(z.unknown());

export type BrandingColor = z.infer<typeof brandingColorSchema>;


export function seedEnvelope(
  hex: string,
  role: SeedRole = "accent",
): BrandingColor {
  const raw = hex.trim();
  return {
    format: CURRENT_FORMAT,
    algo: CURRENT_ALGORITHM,

    semente_hex: isValidHex(raw) ? normalizeHex(raw) : raw,
    papel_da_semente: role,
  };
}
