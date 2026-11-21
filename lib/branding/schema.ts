/** A FORMA do que se grava para a cor de uma instalação — o envelope. */

import { z } from "zod";

import { ehHexValido, normalizarHex } from "./rampa";

/** Versão da FORMA do dado. Ver regra de bump no cabeçalho. */
export const FORMATO_ATUAL = 1;

/** Versão do ALGORITMO de derivação. Ver regra de bump no cabeçalho. */
export const ALGORITMO_ATUAL = 1;

/**
 * O papel que a semente exerce. `accent` pinta o produto; `marca` mantém o hex
 * só como identidade (logo, selo, cabeçalho de e-mail) sem tocar na interface.
 */
export const PAPEIS_DA_SEMENTE = ["accent", "marca"] as const;
export type PapelDaSemente = (typeof PAPEIS_DA_SEMENTE)[number];

export function ehPapelConhecido(papel: string): papel is PapelDaSemente {
  return (PAPEIS_DA_SEMENTE as readonly string[]).includes(papel);
}

export const CAMINHO_DA_SEMENTE = "semente_hex";

export const esquemaDaCorDaMarca = z
  .object({
    format: z.number().int().min(1),
    algo: z.number().int().min(1),
    semente_hex: z
      .string()
      // O validador de hex é o do domínio (`lib/branding/rampa.ts`), não um
      // regex recém-escrito aqui: duas definições de "hex válido" divergem, e a
      // que perde é sempre a que ninguém está olhando.
      .refine(ehHexValido, { message: "semente_hex isn't a color hex" }),
    papel_da_semente: z.string().min(1).default("accent"),
  })
  .catchall(z.unknown());

export type CorDaMarca = z.infer<typeof esquemaDaCorDaMarca>;

/** Monta o envelope da versão de HOJE a partir de um hex cru. */
export function envelopeDeSemente(
  hex: string,
  papel: PapelDaSemente = "accent",
): CorDaMarca {
  const cru = hex.trim();
  return {
    format: FORMATO_ATUAL,
    algo: ALGORITMO_ATUAL,
    // Normaliza só o que JÁ é hex, e passa o resto adiante intacto.
    semente_hex: ehHexValido(cru) ? normalizarHex(cru) : cru,
    papel_da_semente: papel,
  };
}
