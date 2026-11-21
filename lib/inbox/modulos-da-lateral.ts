/** OS MÓDULOS DA LATERAL DO INBOX (#3008) — quais aparecem e em que ordem. */

import { z } from "zod";

/** O catálogo, NA ORDEM EM QUE A LATERAL DESENHA HOJE — de cima para baixo. */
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

/** Onde a preferência é gravada no `raw_user_meta_data` da pessoa. */
export const CHAVE_DOS_MODULOS = "modulos_da_lateral";

/**
 * O que o diálogo escreve em cada linha — o MESMO título que o bloco desenha,
 * para a escolha ter o nome do que aparece na tela.
 */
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

/** O padrão do produto: todos os módulos, na ordem de `MODULOS_DA_LATERAL`. */
export function modulosPadrao(): ModuloDaLateral[] {
  return MODULOS_DA_LATERAL.map((id) => ({ id, visivel: true }));
}

export function ehIdDeModulo(valor: unknown): valor is IdModuloDaLateral {
  return typeof valor === "string" && (MODULOS_DA_LATERAL as readonly string[]).includes(valor);
}

/**
 * O que a action de gravar aceita (Server Action é endpoint público: o tipo do
 * parâmetro não chega ao servidor).
 */
export const moduloDaLateralSchema = z.object({
  id: z.string().refine(ehIdDeModulo, "modulo_desconhecido"),
  visivel: z.boolean(),
});

export const modulosDaLateralSchema = z
  .array(moduloDaLateralSchema)
  .min(1)
  .max(MODULOS_DA_LATERAL.length * 2);

/** A lista COMPLETA e sem repetição, a partir de qualquer entrada. */
export function normalizarModulos(entrada: unknown): ModuloDaLateral[] {
  if (!Array.isArray(entrada)) return modulosPadrao();

  const vistos = new Set<IdModuloDaLateral>();
  const ordenados: ModuloDaLateral[] = [];
  for (const item of entrada) {
    if (typeof item !== "object" || item === null) continue;
    const cru = item as Record<string, unknown>;
    if (!ehIdDeModulo(cru.id) || vistos.has(cru.id)) continue;
    vistos.add(cru.id);
    ordenados.push({ id: cru.id, visivel: cru.visivel !== false });
  }

  if (ordenados.length === 0) return modulosPadrao();

  // Os que faltaram entram no FIM e VISÍVEIS: módulo novo no produto nasce
  // aparecendo, como nasceu para quem nunca configurou nada.
  for (const id of MODULOS_DA_LATERAL) {
    if (!vistos.has(id)) ordenados.push({ id, visivel: true });
  }
  return ordenados;
}

/**
 * Lê a preferência do `raw_user_meta_data` inteiro (não da chave): quem chama
 * já tem o objeto de metadata na mão — a tela, do `getUser`;
 */
export function lerModulosDaLateral(metadata: unknown): ModuloDaLateral[] {
  if (typeof metadata !== "object" || metadata === null) return modulosPadrao();
  return normalizarModulos((metadata as Record<string, unknown>)[CHAVE_DOS_MODULOS]);
}

/** Move um módulo de `de` para `para`, sem perder nem duplicar ninguém. */
export function moverModulo(
  modulos: readonly ModuloDaLateral[],
  de: number,
  para: number,
): ModuloDaLateral[] {
  if (de === para) return modulos as ModuloDaLateral[];
  if (de < 0 || para < 0 || de >= modulos.length || para >= modulos.length) {
    return modulos as ModuloDaLateral[];
  }
  const copia = [...modulos];
  // `de` já passou pela faixa acima: o `splice` devolve exatamente um item.
  const [movido] = copia.splice(de, 1) as [ModuloDaLateral];
  copia.splice(para, 0, movido);
  return copia;
}
