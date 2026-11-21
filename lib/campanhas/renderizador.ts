/** O texto que vai para a pessoa. */

import { variavelDoCatalogo, variaveisDe } from "@/lib/variaveis/catalogo";
import {
  MARCACAO_DE_VARIAVEL,
  resolverVariaveis,
  saudacaoDaHora,
} from "@/lib/variaveis/resolvedor";

/** As variáveis que existem — a lista sai do catálogo único (#3687). */
export const VARIAVEIS_DA_CAMPANHA: readonly string[] = variaveisDe("campanha");

export type VariavelDaCampanha = string;

/** As duas raízes de campo personalizado. Fechadas de propósito: sem elas o token fica literal. */
export const RAIZES_DE_CAMPO = ["lead", "contato"] as const;

/** O que a tela mostra ao lado de cada variável — a descrição é a do catálogo. */
export const DESCRICAO_DA_VARIAVEL: Readonly<Record<string, string>> = Object.fromEntries(
  VARIAVEIS_DA_CAMPANHA.map((nome) => [nome, variavelDoCatalogo(nome)?.descricao ?? nome]),
);

/** Os campos personalizados de um lado só — jsonb lido do banco, nunca percorrido além do próprio mapa. */
export type CamposPersonalizados = Readonly<Record<string, unknown>>;

/** Os valores congelados no snapshot. `saudacao` não entra: ela é da hora do envio. */
export interface ValoresDoDestinatario {
  nome: string | null;
  /** `{{lead.x}}` — campos do negócio. Sem mapa (contato sem negócio), a variável FALTA. */
  lead?: CamposPersonalizados | null;
  /** `{{contato.x}}` — campos do contato. */
  contato?: CamposPersonalizados | null;
}

/** A mesma marcação das quatro telas — a forma mora no resolvedor único. */
const TOKEN_DA_CAMPANHA = MARCACAO_DE_VARIAVEL;

export interface TextoRenderizado {
  texto: string;
  /** Variáveis usadas no texto que não tinham valor. Vazio = pode enviar. */
  faltando: string[];
  /** Tokens que não são variáveis conhecidas — ficam literais, como no Inbox. */
  desconhecidas: string[];
}

/** O texto da campanha, resolvido pelo MESMO resolvedor das outras telas. */
export function renderizar(
  template: string,
  valores: ValoresDoDestinatario,
  quando?: { agora: Date; fuso: string },
): TextoRenderizado {
  const resolvido = resolverVariaveis(
    template,
    {
      nome: valores.nome,
      camposDoNegocio: valores.lead ?? null,
      camposDoContato: valores.contato ?? null,
    },
    {
      fonte: "campanha",
      quandoVazio: "pular",
      agora: quando ? { instante: quando.agora, fuso: quando.fuso } : undefined,
      // O corpo é renderizado DUAS vezes (preparação e envio): o valor entra
      // blindado para a segunda passada não reler o dado como token.
      blindarValores: true,
      desblindarValores: quando !== undefined,
    },
  );

  return {
    texto: resolvido.texto,
    faltando: resolvido.vazias,
    desconhecidas: resolvido.desconhecidas,
  };
}

/** `lead.gancho` → `lead`; `{{lead}}` (sem campo) → `null`, que é token desconhecido. */
function raizDeCampo(bruto: string): string | null {
  const ponto = bruto.indexOf(".");
  if (ponto <= 0) return null;
  const raiz = bruto.slice(0, ponto).toLowerCase();
  return (RAIZES_DE_CAMPO as readonly string[]).includes(raiz) ? raiz : null;
}

/**
 * Quais variáveis um texto usa — para a tela avisar antes, não depois.
 * Inclui os campos personalizados no caminho que o texto escreveu (`lead.gancho`).
 */
export function variaveisUsadas(template: string): string[] {
  const achadas = new Set<string>();
  for (const [, bruto] of template.matchAll(TOKEN_DA_CAMPANHA)) {
    const chave = (bruto ?? "").toLowerCase();
    if ((VARIAVEIS_DA_CAMPANHA as readonly string[]).includes(chave) || raizDeCampo(chave)) {
      achadas.add(chave);
    }
  }
  return [...achadas];
}

/** O corpo usa campo personalizado de cada raiz? */
export function camposUsadosNoTexto(template: string): { lead: boolean; contato: boolean } {
  let lead = false;
  let contato = false;
  for (const [, bruto] of template.matchAll(TOKEN_DA_CAMPANHA)) {
    const raiz = raizDeCampo(bruto ?? "");
    if (raiz === "lead") lead = true;
    if (raiz === "contato") contato = true;
  }
  return { lead, contato };
}

export { saudacaoDaHora };
