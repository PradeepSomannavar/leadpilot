

import { z } from "zod";


export const SIDEBAR_MODULES = [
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

export type SidebarModuleId = (typeof SIDEBAR_MODULES)[number];


export const MODULES_KEY = "modulos_da_lateral";


export const MODULE_LABEL: Record<SidebarModuleId, string> = {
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

export interface SidebarModule {
  id: SidebarModuleId;
  visivel: boolean;
}


export function defaultModules(): SidebarModule[] {
  return SIDEBAR_MODULES.map((id) => ({ id, visivel: true }));
}

export function isModuleId(value: unknown): value is SidebarModuleId {
  return typeof value === "string" && (SIDEBAR_MODULES as readonly string[]).includes(value);
}


export const sidebarModuleSchema = z.object({
  id: z.string().refine(isModuleId, "modulo_desconhecido"),
  visivel: z.boolean(),
});

export const sidebarModulesSchema = z
  .array(sidebarModuleSchema)
  .min(1)
  .max(SIDEBAR_MODULES.length * 2);


export function normalizeModules(entry: unknown): SidebarModule[] {
  if (!Array.isArray(entry)) return defaultModules();

  const seenItems = new Set<SidebarModuleId>();
  const sorted: SidebarModule[] = [];
  for (const item of entry) {
    if (typeof item !== "object" || item === null) continue;
    const raw = item as Record<string, unknown>;
    if (!isModuleId(raw.id) || seenItems.has(raw.id)) continue;
    seenItems.add(raw.id);
    sorted.push({ id: raw.id, visivel: raw.visivel !== false });
  }

  if (sorted.length === 0) return defaultModules();



  for (const id of SIDEBAR_MODULES) {
    if (!seenItems.has(id)) sorted.push({ id, visivel: true });
  }
  return sorted;
}


export function readSidebarModules(metadata: unknown): SidebarModule[] {
  if (typeof metadata !== "object" || metadata === null) return defaultModules();
  return normalizeModules((metadata as Record<string, unknown>)[MODULES_KEY]);
}


export function moveModule(
  modules: readonly SidebarModule[],
  of: number,
  to: number,
): SidebarModule[] {
  if (of === to) return modules as SidebarModule[];
  if (of < 0 || to < 0 || of >= modules.length || to >= modules.length) {
    return modules as SidebarModule[];
  }
  const copy = [...modules];

  const [moved] = copy.splice(of, 1) as [SidebarModule];
  copy.splice(to, 0, moved);
  return copy;
}
