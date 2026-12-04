

import { z } from "zod";

import { ehHexValido, normalizarHex } from "./rampa";


export const FORMATO_ATUAL = 1;


export const ALGORITMO_ATUAL = 1;


export const PAPEIS_DA_SEMENTE = ["accent", "marca"] as const;
export type PapelDaSemente = (typeof PAPEIS_DA_SEMENTE)[number];

export function ehPapelConhecido(role: string): role is PapelDaSemente {
  return (PAPEIS_DA_SEMENTE as readonly string[]).includes(role);
}

export const CAMINHO_DA_SEMENTE = "semente_hex";

export const esquemaDaCorDaMarca = z
  .object({
    format: z.number().int().min(1),
    algo: z.number().int().min(1),
    semente_hex: z
      .string()



      .refine(ehHexValido, { message: "semente_hex isn't a color hex" }),
    papel_da_semente: z.string().min(1).default("accent"),
  })
  .catchall(z.unknown());

export type CorDaMarca = z.infer<typeof esquemaDaCorDaMarca>;


export function envelopeDeSemente(
  hex: string,
  role: PapelDaSemente = "accent",
): CorDaMarca {
  const raw = hex.trim();
  return {
    format: FORMATO_ATUAL,
    algo: ALGORITMO_ATUAL,

    semente_hex: ehHexValido(raw) ? normalizarHex(raw) : raw,
    papel_da_semente: role,
  };
}
