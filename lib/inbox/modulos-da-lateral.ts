

import { z } from "zod";


export const MODULOS_DA_LATERAL = [
  "contato",
  "tags-do-contato",
  "carteira",
  "anuncio",
  "perfil-enriquecido",
  "tags-da-conversa",
  "demandas",
  "tarefas",
  "followup",
  "memoria",
  "roteiros",
  "leads",
  "compras",
  "pedidos",
  "atividade",
  "acervo",
] as const;

export type IdModuloDaLateral = (typeof MODULOS_DA_LATERAL)[number];


export const CHAVE_DOS_MODULOS = "modulos_da_lateral";


export const ROTULO_DO_MODULO: Record<IdModuloDaLateral, string> = {
  contato: "Contact",
  "tags-do-contato": "Contact tags",
  carteira: "Portfolio",
  anuncio: "Source ad",
  "perfil-enriquecido": "About the company",
  "tags-da-conversa": "Conversation tags",
  demandas: "Open cases",
  tarefas: "Tasks for this request",
  followup: "Follow-up",
  memoria: "Contact memory",
  roteiros: "Answers from support scripts",
  leads: "Recent deals",
  compras: "Latest purchases",
  pedidos: "Recent orders",
  atividade: "Activity",
  acervo: "Library",
};

export interface ModuloDaLateral {
  id: IdModuloDaLateral;
  visivel: boolean;
}


export function modulosPadrao(): ModuloDaLateral[] {
  return MODULOS_DA_LATERAL.map((id) => ({ id, visivel: true }));
}

export function ehIdDeModulo(value: unknown): value is IdModuloDaLateral {
  return typeof value === "string" && (MODULOS_DA_LATERAL as readonly string[]).includes(value);
}


export const moduloDaLateralSchema = z.object({
  id: z.string().refine(ehIdDeModulo, "modulo_desconhecido"),
  visivel: z.boolean(),
});

export const modulosDaLateralSchema = z
  .array(moduloDaLateralSchema)
  .min(1)
  .max(MODULOS_DA_LATERAL.length * 2);


export function normalizarModulos(entry: unknown): ModuloDaLateral[] {
  if (!Array.isArray(entry)) return modulosPadrao();

  const seenItems = new Set<IdModuloDaLateral>();
  const sorted: ModuloDaLateral[] = [];
  for (const item of entry) {
    if (typeof item !== "object" || item === null) continue;
    const raw = item as Record<string, unknown>;
    if (!ehIdDeModulo(raw.id) || seenItems.has(raw.id)) continue;
    seenItems.add(raw.id);
    sorted.push({ id: raw.id, visivel: raw.visivel !== false });
  }

  if (sorted.length === 0) return modulosPadrao();



  for (const id of MODULOS_DA_LATERAL) {
    if (!seenItems.has(id)) sorted.push({ id, visivel: true });
  }
  return sorted;
}


export function lerModulosDaLateral(metadata: unknown): ModuloDaLateral[] {
  if (typeof metadata !== "object" || metadata === null) return modulosPadrao();
  return normalizarModulos((metadata as Record<string, unknown>)[CHAVE_DOS_MODULOS]);
}


export function moverModulo(
  modules: readonly ModuloDaLateral[],
  of: number,
  to: number,
): ModuloDaLateral[] {
  if (of === to) return modules as ModuloDaLateral[];
  if (of < 0 || to < 0 || of >= modules.length || to >= modules.length) {
    return modules as ModuloDaLateral[];
  }
  const copy = [...modules];

  const [moved] = copy.splice(of, 1) as [ModuloDaLateral];
  copy.splice(to, 0, moved);
  return copy;
}
