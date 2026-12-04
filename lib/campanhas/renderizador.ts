

import { variavelDoCatalogo, variaveisDe } from "@/lib/variaveis/catalogo";
import {
  MARCACAO_DE_VARIAVEL,
  resolverVariaveis,
  saudacaoDaHora,
} from "@/lib/variaveis/resolvedor";


export const VARIAVEIS_DA_CAMPANHA: readonly string[] = variaveisDe("campanha");

export type VariavelDaCampanha = string;


export const RAIZES_DE_CAMPO = ["lead", "contato"] as const;


export const DESCRICAO_DA_VARIAVEL: Readonly<Record<string, string>> = Object.fromEntries(
  VARIAVEIS_DA_CAMPANHA.map((name) => [name, variavelDoCatalogo(name)?.descricao ?? name]),
);


export type CamposPersonalizados = Readonly<Record<string, unknown>>;


export interface ValoresDoDestinatario {
  nome: string | null;

  lead?: CamposPersonalizados | null;

  contato?: CamposPersonalizados | null;
}


const CAMPAIGN_TOKEN = MARCACAO_DE_VARIAVEL;

export interface TextoRenderizado {
  texto: string;

  faltando: string[];

  desconhecidas: string[];
}


export function renderizar(
  template: string,
  values: ValoresDoDestinatario,
  when?: { agora: Date; fuso: string },
): TextoRenderizado {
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
  return (RAIZES_DE_CAMPO as readonly string[]).includes(root) ? root : null;
}


export function variaveisUsadas(template: string): string[] {
  const found = new Set<string>();
  for (const [, raw] of template.matchAll(CAMPAIGN_TOKEN)) {
    const key = (raw ?? "").toLowerCase();
    if ((VARIAVEIS_DA_CAMPANHA as readonly string[]).includes(key) || rootOfField(key)) {
      found.add(key);
    }
  }
  return [...found];
}


export function camposUsadosNoTexto(template: string): { lead: boolean; contato: boolean } {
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
