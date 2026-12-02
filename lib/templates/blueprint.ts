import { z } from "zod";

export const FORMATO_DO_BLUEPRINT = "respostas-rapidas.blueprint";
export const VERSAO_DO_BLUEPRINT = 1;
export const TIPO_RESPOSTAS_RAPIDAS = "respostas_rapidas";

export const TETO_DE_ITENS_DO_BLUEPRINT = 200;

export const LIMITE_DO_TITULO = 80;
export const LIMITE_DO_CORPO = 4096;
export const LIMITE_DO_ATALHO = 40;

export interface LinhaExportavel {
  title: string;
  body: string;
  shortcut: string | null;
  mostrar_na_barra?: boolean | null;
  midias?: unknown;
}

export interface ItemDoBlueprint {
  titulo: string;
  corpo: string;
  atalho: string | null;
  mostrar_na_barra: boolean;
}

export interface BlueprintDeRespostasRapidas {
  formato: typeof FORMATO_DO_BLUEPRINT;
  versao: typeof VERSAO_DO_BLUEPRINT;
  tipo: typeof TIPO_RESPOSTAS_RAPIDAS;
  gerado_em: string;
  itens: ItemDoBlueprint[];
}

export type MotivoDeRecusa = "formato" | "versao" | "tipo" | "itens";

export type LeituraDoBlueprint =
  | { ok: true; itens: ItemDoBlueprint[] }
  | { ok: false; motivo: MotivoDeRecusa; detalhes?: unknown };

const headerSchema = z.object({
  formato: z.string(),
  versao: z.number(),
  tipo: z.string(),
  itens: z.unknown(),
});

const itemSchema = z.object({
  titulo: z.string().trim().min(1).max(LIMITE_DO_TITULO),
  corpo: z.string().trim().max(LIMITE_DO_CORPO).default(""),
  atalho: z
    .string()
    .trim()
    .min(1)
    .max(LIMITE_DO_ATALHO)
    .nullish()
    .transform((value) => value ?? null),
  mostrar_na_barra: z.boolean().default(true),
});

const itemsSchema = z.array(itemSchema).min(1).max(TETO_DE_ITENS_DO_BLUEPRINT);

export function contarMidias(row: LinhaExportavel): number {
  return Array.isArray(row.midias) ? row.midias.length : 0;
}

export function blueprintDasRespostasRapidas(
  rows: readonly LinhaExportavel[],
  now: Date = new Date(),
): { blueprint: BlueprintDeRespostasRapidas; midiasNaoExportadas: number } {
  const items: ItemDoBlueprint[] = rows.map((rowLocal) => ({
    titulo: rowLocal.title,
    corpo: rowLocal.body,
    atalho: rowLocal.shortcut,
    mostrar_na_barra: rowLocal.mostrar_na_barra ?? true,
  }));

  return {
    blueprint: {
      formato: FORMATO_DO_BLUEPRINT,
      versao: VERSAO_DO_BLUEPRINT,
      tipo: TIPO_RESPOSTAS_RAPIDAS,
      gerado_em: now.toISOString(),
      itens: items,
    },
    midiasNaoExportadas: rows.reduce((total, rowLocal2) => total + contarMidias(rowLocal2), 0),
  };
}

export function nomeDoArquivo(nowLocal: Date = new Date()): string {
  return `respostas-rapidas-${nowLocal.toISOString().slice(0, 10)}.json`;
}

export function lerBlueprintDeRespostasRapidas(raw: unknown): LeituraDoBlueprint {
  const header = headerSchema.safeParse(raw);
  if (!header.success) return { ok: false, motivo: "formato" };
  if (header.data.formato !== FORMATO_DO_BLUEPRINT) return { ok: false, motivo: "formato" };
  if (header.data.versao !== VERSAO_DO_BLUEPRINT) return { ok: false, motivo: "versao" };
  if (header.data.tipo !== TIPO_RESPOSTAS_RAPIDAS) return { ok: false, motivo: "tipo" };

  const itemsLocal = itemsSchema.safeParse(header.data.itens);
  if (!itemsLocal.success) {
    return {
      ok: false,
      motivo: "itens",
      detalhes: {
        itens: itemsLocal.error.issues.slice(0, 20).map((problem) => ({
          caminho: problem.path.join("."),
          mensagem: problem.message,
        })),
      },
    };
  }
  return { ok: true, itens: itemsLocal.data };
}
