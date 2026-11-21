import { z } from "zod";

import { MAXIMO_DE_FOTOS } from "@/lib/catalogo/fotos";

/** O CONTRATO DO CATÁLOGO — um só, lido pela tela E pela rota. */

/** Como o produto entrou no catálogo. Vocabulário ABERTO, sem CHECK no banco. */
export const ORIGENS_DO_PRODUTO = ["manual", "planilha", "nuvemshop"] as const;
export type OrigemDoProduto = (typeof ORIGENS_DO_PRODUTO)[number];

/** Preço em texto livre → centavos. */
export function precoParaCentavos(entrada: string): number | null {
  // Só moeda e espaço são ruído conhecido. O `\u00A0` é o espaço não-quebrável
  // que o Excel gera ao formatar como moeda, e ele não casa `\s` em toda engine.
  const semRuido = entrada.replace(/\u00A0/g, " ").replace(/R\$/gi, " ").trim();
  // Qualquer coisa fora de dígito e separador significa que não sabemos ler
  // esta célula — e não saber é um desfecho melhor que chutar.
  if (!/^\d[\d.,]*$/.test(semRuido)) return null;
  const limpo = semRuido;

  const ultimoPonto = limpo.lastIndexOf(".");
  const ultimaVirgula = limpo.lastIndexOf(",");
  const corte = Math.max(ultimoPonto, ultimaVirgula);

  let inteiros = limpo;
  let decimais = "";
  if (corte !== -1) {
    const depois = limpo.slice(corte + 1);
    // Um ou dois dígitos depois do último separador = centavos, porque grupo de
    // milhar tem sempre TRÊS. Três dígitos, ou nenhum, é separador de milhar.
    if (/^\d{1,2}$/.test(depois)) {
      inteiros = limpo.slice(0, corte);
      decimais = depois;
    }
  }

  const so = inteiros.replace(/[.,]/g, "");
  if (so === "" || !/^\d+$/.test(so)) return null;
  return Number(so) * 100 + Number(decimais.padEnd(2, "0") || 0);
}

const codigo = z
  .string()
  .trim()
  .min(1, "the code can't be blank")
  .max(60)
  // Sem espaço nas pontas nem espaço duplo: o código é identidade, e "IP15 "
  // criando uma segunda linha de "IP15" é duplicata que ninguém vê.
  .transform((v) => v.replace(/\s+/g, " "));

const nome = z.string().trim().min(2, "the name needs at least 2 letters").max(200);

/** A FOTO QUE VEM POR URL — a lista que a rota BAIXA e guarda (#3587, fatia 1). */
const urlDeFoto = z.string().trim().min(1, "the photo is blank").max(2000);

/** O que o `fetch` do servidor consegue abrir: `data:`/`file:`/`ftp:` não. */
function ehEnderecoHttp(valor: string): boolean {
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    return false;
  }
  return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
}

/**
 * A lista, na ordem da capa. A recusa nomeia o ITEM (posição e URL) porque o
 * conserto é no corpo de quem chamou, não no servidor.
 */
const fotos = z
  .array(urlDeFoto)
  .max(MAXIMO_DE_FOTOS, `the list accepts at most ${MAXIMO_DE_FOTOS} photos, in cover order`)
  .superRefine((lista, ctx) => {
    lista.forEach((valor, indice) => {
      if (ehEnderecoHttp(valor)) return;
      ctx.addIssue({
        code: "custom",
        path: [indice],
        message: `photo ${indice + 1} isn't an http(s) address: ${valor}`,
      });
    });
  });

export const produtoCreateSchema = z.object({
  codigo,
  nome,
  descricao: z.string().trim().max(2000).optional(),
  marca: z.string().trim().max(80).optional(),
  categoria: z.string().trim().max(80).optional(),
  capacidade: z.string().trim().max(60).optional(),
  preco_cents: z.number().int().min(0, "price can't be negative"),
  // ⚠️ `moeda` NÃO entra aqui de propósito, e a ausência é a regra.
  custo_cents: z.number().int().min(0).nullable().optional(),
  controla_estoque: z.boolean().default(true),
  quantidade: z.number().int().min(0).default(0),
  ativo: z.boolean().default(true),
  imagem_url: z.string().trim().url().max(2000).optional(),
  /** As URLs das fotos, na ordem da capa (ver `fotos` acima). */
  fotos: fotos.optional(),
});

/** Tudo opcional: o PATCH muda o que veio e não encosta no resto. */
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
  /** Caminhos em `catalog-photos`, na ordem da tela (migration 0390). */
  fotos: string[];
  updated_at: string;
}

/** As colunas que a tela e a rota leem — uma lista, não duas. */
export const COLUNAS_DO_PRODUTO =
  "id, codigo, nome, descricao, marca, categoria, capacidade, preco_cents, moeda, custo_cents, " +
  "controla_estoque, quantidade, ativo, origem, imagem_url, fotos, updated_at";
