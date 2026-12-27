
import { z } from "zod";

import type { SourceMode, ExternalTable } from "./types";

/** Espelha o CHECK de `external_db_connections.source_mode` e `ModoDeFontes`. */
export const SOURCE_MODES = ["all", "list"] as const satisfies readonly SourceMode[];

export const MAX_SOURCES = 200;
export const MAX_COLUMNS_PER_SOURCE = 200;
export const MAX_DESCRICAO = 300;


export const MAX_SOURCE_BYTES = 262144;


function textAsJsonb(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(textAsJsonb).join(", ")}]`;
  if (typeof value === "object") {
    const pairs = Object.entries(value).map(([key, content]) => `${JSON.stringify(key)}: ${textAsJsonb(content)}`);
    return `{${pairs.join(", ")}}`;
  }
  return JSON.stringify(value);
}


export function jsonbSize(valueLocal: unknown): number {
  return new TextEncoder().encode(textAsJsonb(valueLocal)).length;
}

export const sourceSchema = z
  .object({
    schema: z.string().trim().min(1).max(128),
    tabela: z.string().trim().min(1).max(128),

    colunas: z.array(z.string().trim().min(1).max(128)).min(1).max(MAX_COLUMNS_PER_SOURCE).nullable(),
    descricao: z.string().trim().max(MAX_DESCRICAO),
  })
  .strict();

export const sourcesSchema = z
  .array(sourceSchema)
  .max(MAX_SOURCES)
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
  .refine((sourcesLocal) => jsonbSize(sourcesToDatabase(sourcesLocal)) <= MAX_SOURCE_BYTES, {
    message: "the source list is over 256 KiB; enable fewer tables or fewer columns",
  });

export type Source = z.infer<typeof sourceSchema>;

const databaseSourceSchema = z.strictObject({
  schema: sourceSchema.shape.schema,
  table: sourceSchema.shape.tabela,
  columns: sourceSchema.shape.colunas,
  description: sourceSchema.shape.descricao,
});

export function sourcesToDatabase(sources: readonly Source[]) {
  return sources.map(({ schema, tabela, colunas, descricao }) => ({
    schema, table: tabela, columns: colunas, description: descricao,
  }));
}

export interface SourceRule {
  modo: SourceMode;
  fontes: readonly Source[];
}


export function readSourcesFromDatabase(raw: unknown): { ok: true; fontes: Source[] } | { ok: false } {
  const stored = z.array(databaseSourceSchema).max(MAX_SOURCES).safeParse(raw);
  const sources = stored.success
    ? stored.data.map(({ schema, table, columns, description }) => ({
        schema, tabela: table, colunas: columns, descricao: description,
      }))
    : raw;
  const read = sourcesSchema.safeParse(sources);
  return read.success ? { ok: true, fontes: read.data } : { ok: false };
}

function sourceOf(rule: SourceRule, schema: string, table: string): Source | undefined {
  return rule.fontes.find((f) => f.schema === schema && f.tabela === table);
}


export function isTableAllowed(ruleLocal: SourceRule, schema: string, tableLocal: string): boolean {
  return ruleLocal.modo === "all" || sourceOf(ruleLocal, schema, tableLocal) !== undefined;
}


export function applyToCatalog(ruleLocal2: SourceRule, tables: ExternalTable[]): ExternalTable[] {
  if (ruleLocal2.modo === "all") return tables;

  const visible: ExternalTable[] = [];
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


export function allowedColumns(ruleLocal3: SourceRule, tableLocal2: ExternalTable | null): Set<string> | null {
  if (tableLocal2 === null) return null;
  const real = new Set(tableLocal2.colunas.map((c) => c.nome));
  if (ruleLocal3.modo === "all") return real;

  const sourceLocal2 = sourceOf(ruleLocal3, tableLocal2.schema, tableLocal2.nome);
  if (!sourceLocal2) return null;
  if (sourceLocal2.colunas === null) return real;
  return new Set(sourceLocal2.colunas.filter((c) => real.has(c)));
}
