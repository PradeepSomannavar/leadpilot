/** FONTES LIBERADAS — o que o assistente e a grade podem ler de uma conexão. */
import { z } from "zod";

import type { ModoDeFontes, TabelaExterna } from "./types";

/** Espelha o CHECK de `external_db_connections.source_mode` e `ModoDeFontes`. */
export const MODOS_DE_FONTES = ["all", "list"] as const satisfies readonly ModoDeFontes[];

export const MAX_FONTES = 200;
export const MAX_COLUNAS_POR_FONTE = 200;
export const MAX_DESCRICAO = 300;

/**
 * Teto de bytes da lista de fontes. **Espelha o CHECK da migration
 * `20261009071741_0618_banco_externo_fontes_liberadas.sql`** …
 */
export const MAX_BYTES_DAS_FONTES = 262144;

/**
 * O texto que o Postgres emite ao converter o valor para `jsonb` e de volta
 * para texto (o `sources::text` do CHECK):
 */
function textoComoJsonb(valor: unknown): string {
  if (valor === null || valor === undefined) return "null";
  if (Array.isArray(valor)) return `[${valor.map(textoComoJsonb).join(", ")}]`;
  if (typeof valor === "object") {
    const pares = Object.entries(valor).map(([chave, conteudo]) => `${JSON.stringify(chave)}: ${textoComoJsonb(conteudo)}`);
    return `{${pares.join(", ")}}`;
  }
  return JSON.stringify(valor);
}

/**
 * Bytes UTF-8 do valor como o `jsonb::text` do Postgres o emite — a mesma
 * medida do `octet_length(sources::text)` do CHECK (acento conta 2 bytes). …
 */
export function tamanhoComoJsonb(valor: unknown): number {
  return new TextEncoder().encode(textoComoJsonb(valor)).length;
}

export const fonteSchema = z
  .object({
    schema: z.string().trim().min(1).max(128),
    tabela: z.string().trim().min(1).max(128),
    /** `null` = todas as colunas visíveis ao usuário do banco; lista vazia não existe. */
    colunas: z.array(z.string().trim().min(1).max(128)).min(1).max(MAX_COLUNAS_POR_FONTE).nullable(),
    descricao: z.string().trim().max(MAX_DESCRICAO),
  })
  .strict();

export const fontesSchema = z
  .array(fonteSchema)
  .max(MAX_FONTES)
  .superRefine((fontes, ctx) => {
    const vistas = new Set<string>();
    fontes.forEach((fonte, indice) => {
      const chave = `${fonte.schema}\u0000${fonte.tabela}`;
      if (vistas.has(chave)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [indice],
          message: "repeated source (same schema and same table)",
        });
      }
      vistas.add(chave);
    });
  })
  // O banco corta em 256 KiB (CHECK com `octet_length(sources::text)`): sem
  // este teto no Zod, um corpo válido por aqui estourava lá e o PUT devolvia
  // 500 em vez de 422. A medida é a do jsonb (`tamanhoComoJsonb`), não a do
  // `JSON.stringify` — ver o teste "mede como o jsonb" ao lado.
  .refine((fontes) => tamanhoComoJsonb(fontes) <= MAX_BYTES_DAS_FONTES, {
    message: "the source list is over 256 KiB; enable fewer tables or fewer columns",
  });

export type Fonte = z.infer<typeof fonteSchema>;

export interface RegraDeFontes {
  modo: ModoDeFontes;
  fontes: readonly Fonte[];
}

/** Interpreta o que veio do banco. Falha FECHADA: lixo é `{ ok: false }`. */
export function lerFontesDoBanco(bruto: unknown): { ok: true; fontes: Fonte[] } | { ok: false } {
  const lido = fontesSchema.safeParse(bruto);
  return lido.success ? { ok: true, fontes: lido.data } : { ok: false };
}

function fonteDe(regra: RegraDeFontes, schema: string, tabela: string): Fonte | undefined {
  return regra.fontes.find((f) => f.schema === schema && f.tabela === tabela);
}

/** Esta tabela pode ser lida? `all` libera qualquer uma; `list` só a marcada. */
export function tabelaLiberada(regra: RegraDeFontes, schema: string, tabela: string): boolean {
  return regra.modo === "all" || fonteDe(regra, schema, tabela) !== undefined;
}

/**
 * O catálogo como o assistente e a grade o veem. Em `list`, só as fontes
 * marcadas, NA ORDEM DA LISTA, com a descrição do administrador e só as colunas …
 */
export function aplicarAoCatalogo(regra: RegraDeFontes, tabelas: TabelaExterna[]): TabelaExterna[] {
  if (regra.modo === "all") return tabelas;

  const visiveis: TabelaExterna[] = [];
  for (const fonte of regra.fontes) {
    const real = tabelas.find((t) => t.schema === fonte.schema && t.nome === fonte.tabela);
    if (!real) continue; // sumiu do banco de origem: ignorada, sem erro

    const colunas = fonte.colunas === null ? real.colunas : real.colunas.filter((c) => fonte.colunas!.includes(c.nome));
    const visiveisPorNome = new Set(colunas.map((c) => c.nome));
    visiveis.push({
      ...real,
      colunas,
      // Uma coluna de chave escondida não pode vazar o NOME por aqui.
      chavePrimaria: real.chavePrimaria.filter((c) => visiveisPorNome.has(c)),
      ...(fonte.descricao ? { descricao: fonte.descricao } : {}),
    });
  }
  return visiveis;
}

/** As colunas que podem ser usadas em projeção, FILTRO e ORDENAÇÃO. */
export function colunasLiberadas(regra: RegraDeFontes, tabela: TabelaExterna | null): Set<string> | null {
  if (tabela === null) return null;
  const real = new Set(tabela.colunas.map((c) => c.nome));
  if (regra.modo === "all") return real;

  const fonte = fonteDe(regra, tabela.schema, tabela.nome);
  if (!fonte) return null;
  if (fonte.colunas === null) return real;
  return new Set(fonte.colunas.filter((c) => real.has(c)));
}
