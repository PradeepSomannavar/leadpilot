

import { variavelDoCatalogo, variaveisDe } from "@/lib/variaveis/catalogo";
import {
  MARCACAO_DE_VARIAVEL,
  resolverVariaveis,
  saudacaoDaHora,
} from "@/lib/variaveis/resolvedor";


export const CAMPAIGN_VARIABLES: readonly string[] = variaveisDe("campanha");

export type CampaignVariable = string;


export const FIELD_ROOTS = ["lead", "contato"] as const;


export const VARIABLE_DESCRIPTION: Readonly<Record<string, string>> = Object.fromEntries(
  CAMPAIGN_VARIABLES.map((name) => [name, variavelDoCatalogo(name)?.descricao ?? name]),
);


export type CustomFields = Readonly<Record<string, unknown>>;


export interface RecipientValues {
  nome: string | null;

  lead?: CustomFields | null;

  contato?: CustomFields | null;
}


const CAMPAIGN_TOKEN = MARCACAO_DE_VARIAVEL;

export interface RenderedText {
  texto: string;

  faltando: string[];

  desconhecidas: string[];
}


export function render(
  template: string,
  values: RecipientValues,
  when?: { agora: Date; fuso: string },
): RenderedText {
  const resolved = resolverVariaveis(
    template,
    {
      nome: values.nome,
      camposDoNegocio: values.lead ?? null,
      camposDoContato: values.contato ?? null,
    },
    {
      fonte: "campanha",
      quandoVazio: "pular",
      agora: when ? { instante: when.agora, fuso: when.fuso } : undefined,


      blindarValores: true,
      desblindarValores: when !== undefined,
    },
  );

  return {
    texto: resolved.texto,
    faltando: resolved.vazias,
    desconhecidas: resolved.desconhecidas,
  };
}


function rootOfField(raw: string): string | null {
  const point = raw.indexOf(".");
  if (point <= 0) return null;
  const root = raw.slice(0, point).toLowerCase();
  return (FIELD_ROOTS as readonly string[]).includes(root) ? root : null;
}


export function usedVariables(template: string): string[] {
  const found = new Set<string>();
  for (const [, raw] of template.matchAll(CAMPAIGN_TOKEN)) {
    const key = (raw ?? "").toLowerCase();
    if ((CAMPAIGN_VARIABLES as readonly string[]).includes(key) || rootOfField(key)) {
      found.add(key);
    }
  }
  return [...found];
}


export function fieldsUsedInText(template: string): { lead: boolean; contato: boolean } {
  let lead = false;
  let contact = false;
  for (const [, raw] of template.matchAll(CAMPAIGN_TOKEN)) {
    const root = rootOfField(raw ?? "");
    if (root === "lead") lead = true;
    if (root === "contato") contact = true;
  }
  return { lead, contato: contact };
}

export { saudacaoDaHora };
