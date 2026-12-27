import { z } from "zod";

export const BLUEPRINT_FORMAT = "respostas-rapidas.blueprint";
export const BLUEPRINT_VERSION = 1;
export const QUICK_REPLIES_TYPE = "respostas_rapidas";

export const BLUEPRINT_ITEM_CAP = 200;

export const TITLE_LIMIT = 80;
export const BODY_LIMIT = 4096;
export const SHORTCUT_LIMIT = 40;

export interface ExportableRow {
  title: string;
  body: string;
  shortcut: string | null;
  mostrar_na_barra?: boolean | null;
  midias?: unknown;
}

export interface BlueprintItem {
  titulo: string;
  corpo: string;
  atalho: string | null;
  mostrar_na_barra: boolean;
}

export interface QuickReplyBlueprint {
  formato: typeof BLUEPRINT_FORMAT;
  versao: typeof BLUEPRINT_VERSION;
  tipo: typeof QUICK_REPLIES_TYPE;
  gerado_em: string;
  itens: BlueprintItem[];
}

export type RejectionReason = "formato" | "versao" | "tipo" | "itens";

export type BlueprintReadResult =
  | { ok: true; itens: BlueprintItem[] }
  | { ok: false; motivo: RejectionReason; detalhes?: unknown };

const headerSchema = z.object({
  formato: z.string(),
  versao: z.number(),
  tipo: z.string(),
  itens: z.unknown(),
});

const itemSchema = z.object({
  titulo: z.string().trim().min(1).max(TITLE_LIMIT),
  corpo: z.string().trim().max(BODY_LIMIT).default(""),
  atalho: z
    .string()
    .trim()
    .min(1)
    .max(SHORTCUT_LIMIT)
    .nullish()
    .transform((value) => value ?? null),
  mostrar_na_barra: z.boolean().default(true),
});

const itemsSchema = z.array(itemSchema).min(1).max(BLUEPRINT_ITEM_CAP);

export function countMedia(row: ExportableRow): number {
  return Array.isArray(row.midias) ? row.midias.length : 0;
}

export function quickReplyBlueprint(
  rows: readonly ExportableRow[],
  now: Date = new Date(),
): { blueprint: QuickReplyBlueprint; midiasNaoExportadas: number } {
  const items: BlueprintItem[] = rows.map((rowLocal) => ({
    titulo: rowLocal.title,
    corpo: rowLocal.body,
    atalho: rowLocal.shortcut,
    mostrar_na_barra: rowLocal.mostrar_na_barra ?? true,
  }));

  return {
    blueprint: {
      formato: BLUEPRINT_FORMAT,
      versao: BLUEPRINT_VERSION,
      tipo: QUICK_REPLIES_TYPE,
      gerado_em: now.toISOString(),
      itens: items,
    },
    midiasNaoExportadas: rows.reduce((total, rowLocal2) => total + countMedia(rowLocal2), 0),
  };
}

export function fileName(nowLocal: Date = new Date()): string {
  return `respostas-rapidas-${nowLocal.toISOString().slice(0, 10)}.json`;
}

export function readQuickReplyBlueprint(raw: unknown): BlueprintReadResult {
  const header = headerSchema.safeParse(raw);
  if (!header.success) return { ok: false, motivo: "formato" };
  if (header.data.formato !== BLUEPRINT_FORMAT) return { ok: false, motivo: "formato" };
  if (header.data.versao !== BLUEPRINT_VERSION) return { ok: false, motivo: "versao" };
  if (header.data.tipo !== QUICK_REPLIES_TYPE) return { ok: false, motivo: "tipo" };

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
