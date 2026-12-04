// lib/propostas/briefing-universal.ts
import { z } from "zod";

export interface CategoriaDoBriefing {
  chave: string;
  rotulo: string;
  /** Como perguntar — com exemplo de mais de um tipo de produto, nunca de um nicho só. */
  orientacao: string;
}

export const CATEGORIAS_DO_BRIEFING: readonly CategoriaDoBriefing[] = [
  {
    chave: "objetivo",
    rotulo: "Objetivo",
    orientacao:
      "What the customer wants to solve with this project. For a website, what the pages are for; for an automation, which manual work goes away; for a special project, which problem ends.",
  },
  {
    chave: "entregas",
    rotulo: "Entregas",
    orientacao:
      "What will be delivered at the end. For a website, the pages and features; for an automation, the flows and integrations; for a special project, each agreed stage.",
  },
  {
    chave: "o_que_o_cliente_tem",
    rotulo: "What the customer already has",
    orientacao:
      "What already exists and the access needed. For a website, domain, hosting and logo; for an automation, access to accounts and APIs; for a special project, materials and credentials.",
  },
  {
    chave: "responsabilidades",
    rotulo: "Responsabilidades",
    orientacao:
      "What stays with the customer and what stays with the company. Who writes the copy, who provides photos and materials, who tests and approves each part — it applies to website, automation and special project alike.",
  },
  {
    chave: "prazo",
    rotulo: "Deadline",
    orientacao:
      "When the customer needs this ready, and whether there's a date that can't slip — launch, event, campaign. It applies to website, automation and special project.",
  },
  {
    chave: "decisao_e_orcamento",
    rotulo: "Decision and budget",
    orientacao:
      "Who decides on hiring and how much they intend to invest. A value range works, it doesn't need an exact number — whether it's a website, an automation or a special project.",
  },
  {
    chave: "referencia",
    rotulo: "Reference",
    orientacao:
      "An example of what the customer likes — a website, an automation they use, a similar project — or what they absolutely don't want.",
  },
] as const;

export const CHAVES_DO_BRIEFING: readonly string[] = CATEGORIAS_DO_BRIEFING.map((c) => c.chave);

export function rotuloDaCategoria(key: string): string {
  return CATEGORIAS_DO_BRIEFING.find((c) => c.chave === key)?.rotulo ?? key;
}

const responseOfCategory = z.union([
  z.string().min(1),
  z.literal("cliente_nao_sabe"),
  z.literal("nao_se_aplica"),
]);


export const nucleoDoBriefingSchema = z.object({
  objetivo: responseOfCategory,
  entregas: responseOfCategory,
  o_que_o_cliente_tem: responseOfCategory,
  responsabilidades: responseOfCategory,
  prazo: responseOfCategory,
  decisao_e_orcamento: responseOfCategory,
  referencia: responseOfCategory,
});

export type NucleoDoBriefing = z.infer<typeof nucleoDoBriefingSchema>;


export const confirmacaoDoBriefingSchema = z.object({
  frase_do_cliente: z.string().min(1),
});

function coreOf(briefing: unknown): Record<string, unknown> {
  if (!briefing || typeof briefing !== "object" || Array.isArray(briefing)) return {};
  const core = (briefing as Record<string, unknown>).nucleo;
  if (!core || typeof core !== "object" || Array.isArray(core)) return {};
  return core as Record<string, unknown>;
}

/**
 * As chaves do núcleo ausentes ou vazias. "cliente_nao_sabe" e "nao_se_aplica"
 * contam como preenchidas — são a saída para a conversa nunca travar.
 */
export function categoriasFaltando(briefing: unknown): string[] {
  const core = coreOf(briefing);
  return CHAVES_DO_BRIEFING.filter((key) => {
    const value = core[key];
    return typeof value !== "string" || value.trim().length === 0;
  });
}


export function normalizar(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}


export function fraseConfere(sentence: unknown, messagesReceived: string[]): boolean {
  if (typeof sentence !== "string") return false;
  const target = normalizar(sentence);
  if (target.length === 0) return false;
  return messagesReceived.some((message) => {
    const text = normalizar(message);
    return text === target || (target.length >= 12 && text.includes(target));
  });
}
