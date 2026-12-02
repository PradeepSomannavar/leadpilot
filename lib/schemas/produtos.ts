import { z } from "zod";

import { MAXIMO_DE_FOTOS } from "@/lib/catalogo/fotos";


export const ORIGENS_DO_PRODUTO = ["manual", "planilha", "nuvemshop"] as const;
export type OrigemDoProduto = (typeof ORIGENS_DO_PRODUTO)[number];

export function precoParaCentavos(entry: string): number | null {
  const withoutNoise = entry.replace(/\u00A0/g, " ").replace(/R\$/gi, " ").trim();
  if (!/^\d[\d.,]*$/.test(withoutNoise)) return null;
  const clean = withoutNoise;

  const lastPoint = clean.lastIndexOf(".");
  const lastComma = clean.lastIndexOf(",");
  const cutoff = Math.max(lastPoint, lastComma);

  let integers = clean;
  let decimals = "";
  if (cutoff !== -1) {
    const after = clean.slice(cutoff + 1);
    if (/^\d{1,2}$/.test(after)) {
      integers = clean.slice(0, cutoff);
      decimals = after;
    }
  }

  const only = integers.replace(/[.,]/g, "");
  if (only === "" || !/^\d+$/.test(only)) return null;
  return Number(only) * 100 + Number(decimals.padEnd(2, "0") || 0);
}

const codeLocal = z
  .string()
  .trim()
  .min(1, "the code can't be blank")
  .max(60)
  .transform((v) => v.replace(/\s+/g, " "));

const name = z.string().trim().min(2, "the name needs at least 2 letters").max(200);

const urlOfPhoto = z.string().trim().min(1, "the photo is blank").max(2000);

function isAddressHttp(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
}

const photos = z
  .array(urlOfPhoto)
  .max(MAXIMO_DE_FOTOS, `the list accepts at most ${MAXIMO_DE_FOTOS} photos, in cover order`)
  .superRefine((list, ctx) => {
    list.forEach((valueLocal, index) => {
      if (isAddressHttp(valueLocal)) return;
      ctx.addIssue({
        code: "custom",
        path: [index],
        message: `photo ${index + 1} isn't an http(s) address: ${valueLocal}`,
      });
    });
  });

export const produtoCreateSchema = z.object({
  codigo: codeLocal,
  nome: name,
  descricao: z.string().trim().max(2000).optional(),
  marca: z.string().trim().max(80).optional(),
  categoria: z.string().trim().max(80).optional(),
  capacidade: z.string().trim().max(60).optional(),
  preco_cents: z.number().int().min(0, "price can't be negative"),
  custo_cents: z.number().int().min(0).nullable().optional(),
  controla_estoque: z.boolean().default(true),
  quantidade: z.number().int().min(0).default(0),
  ativo: z.boolean().default(true),
  imagem_url: z.string().trim().url().max(2000).optional(),
  /** As URLs das fotos, na ordem da capa (ver `fotos` acima). */
    fotos: photos.optional(),
});

export const produtoPatchSchema = produtoCreateSchema.partial().extend({
  controla_estoque: z.boolean().optional(),
  quantidade: z.number().int().min(0).optional(),
  ativo: z.boolean().optional(),
});

export type ProdutoCreate = z.infer<typeof produtoCreateSchema>;
export type ProdutoPatch = z.infer<typeof produtoPatchSchema>;

export interface Produto {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  marca: string | null;
  categoria: string | null;
  capacidade: string | null;
  preco_cents: number;
  moeda: string;
  custo_cents: number | null;
  controla_estoque: boolean;
  quantidade: number;
  ativo: boolean;
  origem: string;
  imagem_url: string | null;
  fotos: string[];
  updated_at: string;
}

export const COLUNAS_DO_PRODUTO =
  "id, codigo, nome, descricao, marca, categoria, capacidade, preco_cents, moeda, custo_cents, " +
  "controla_estoque, quantidade, ativo, origem, imagem_url, fotos, updated_at";
