
import { z } from "zod";

import type { ModoDeFontes, TabelaExterna } from "./types";

/** Espelha o CHECK de `external_db_connections.source_mode` e `ModoDeFontes`. */
export const MODOS_DE_FONTES = ["all", "list"] as const satisfies readonly ModoDeFontes[];

export const MAX_FONTES = 200;
export const MAX_COLUNAS_POR_FONTE = 200;
export const MAX_DESCRICAO = 300;


export const MAX_BYTES_DAS_FONTES = 262144;


function textAsJsonb(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(textAsJsonb).join(", ")}]`;
  if (typeof value === "object") {
    const pairs = Object.entries(value).map(([key, content]) => `${JSON.stringify(key)}: ${textAsJsonb(content)}`);
    return `{${pairs.join(", ")}}`;
  }
  return JSON.stringify(value);
}


export function tamanhoComoJsonb(valueLocal: unknown): number {
  return new TextEncoder().encode(textAsJsonb(valueLocal)).length;
}

export const fonteSchema = z
  .object({
    schema: z.string().trim().min(1).max(128),
    tabela: z.string().trim().min(1).max(128),

    colunas: z.array(z.string().trim().min(1).max(128)).min(1).max(MAX_COLUNAS_POR_FONTE).nullable(),
    descricao: z.string().trim().max(MAX_DESCRICAO),
  })
  .strict();

export const fontesSchema = z
  .array(fonteSchema)
  .max(MAX_FONTES)
  .superRefine((sources, ctx) => {
    const seen = new Set<string>();
    sources.forEach((source, index) => {
      const keyLocal = `${source.schema}\u0000${source.tabela}`;
      if (seen.has(keyLocal)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index],
          message: "repeated source (same schema and same table)",
        });
      }
      seen.add(keyLocal);
    });
  })
  // O banco corta em 256 KiB (CHECK com `octet_length(sources::text)`): sem
  // este teto no Zod, um corpo válido por aqui estourava lá e o PUT devolvia
  // 500 em vez de 422. A medida é a do jsonb (`tamanhoComoJsonb`), não a do
  // `JSON.stringify` — ver o teste "mede como o jsonb" ao lado.
  .refine((sourcesLocal) => tamanhoComoJsonb(sourcesLocal) <= MAX_BYTES_DAS_FONTES, {
    message: "the source list is over 256 KiB; enable fewer tables or fewer columns",
  });

export type Fonte = z.infer<typeof fonteSchema>;

export interface RegraDeFontes {
  modo: ModoDeFontes;
  fontes: readonly Fonte[];
}


export function lerFontesDoBanco(raw: unknown): { ok: true; fontes: Fonte[] } | { ok: false } {
  const read = fontesSchema.safeParse(raw);
  return read.success ? { ok: true, fontes: read.data } : { ok: false };
}

function sourceOf(rule: RegraDeFontes, schema: string, table: string): Fonte | undefined {
  return rule.fontes.find((f) => f.schema === schema && f.tabela === table);
}


export function tabelaLiberada(ruleLocal: RegraDeFontes, schema: string, tableLocal: string): boolean {
  return ruleLocal.modo === "all" || sourceOf(ruleLocal, schema, tableLocal) !== undefined;
}


export function aplicarAoCatalogo(ruleLocal2: RegraDeFontes, tables: TabelaExterna[]): TabelaExterna[] {
  if (ruleLocal2.modo === "all") return tables;

  const visible: TabelaExterna[] = [];
  for (const sourceLocal of ruleLocal2.fontes) {
    const real = tables.find((t) => t.schema === sourceLocal.schema && t.nome === sourceLocal.tabela);
    if (!real) continue;

    const columns = sourceLocal.colunas === null ? real.colunas : real.colunas.filter((c) => sourceLocal.colunas!.includes(c.nome));
    const visibleByName = new Set(columns.map((c) => c.nome));
    visible.push({
      ...real,
      colunas: columns,

      chavePrimaria: real.chavePrimaria.filter((c) => visibleByName.has(c)),
      ...(sourceLocal.descricao ? { descricao: sourceLocal.descricao } : {}),
    });
  }
  return visible;
}


export function colunasLiberadas(ruleLocal3: RegraDeFontes, tableLocal2: TabelaExterna | null): Set<string> | null {
  if (tableLocal2 === null) return null;
  const real = new Set(tableLocal2.colunas.map((c) => c.nome));
  if (ruleLocal3.modo === "all") return real;

  const sourceLocal2 = sourceOf(ruleLocal3, tableLocal2.schema, tableLocal2.nome);
  if (!sourceLocal2) return null;
  if (sourceLocal2.colunas === null) return real;
  return new Set(sourceLocal2.colunas.filter((c) => real.has(c)));
}
