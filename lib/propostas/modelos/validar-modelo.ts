// lib/propostas/modelos/validar-modelo.ts
import { extrairVariaveis } from "../documento/variaveis";
import type { SecaoDoModelo } from "./tipos";

export interface ModeloEditavel {
  nome: string;
  descricao: string | null;
  sections: SecaoDoModelo[];
  sectionOrder: string[];
}

export interface ErroDeModelo {
  campo: string;
  mensagem: string;
}

const ID_DE_SECAO = /^[a-z][a-z0-9_]{0,40}$/;
const SEGMENTOS_PROIBIDOS = new Set(["__proto__", "constructor", "prototype"]);
const MAXIMO_DE_SECOES = 40;

export function validarModelo(m: ModeloEditavel): ErroDeModelo[] {
  const erros: ErroDeModelo[] = [];
  const nome = m.nome.trim();
  if (nome.length < 2 || nome.length > 80) erros.push({ campo: "nome", mensagem: "The name must be 2 to 80 characters long." });
  if ((m.descricao ?? "").length > 300) erros.push({ campo: "descricao", mensagem: "The description is over 300 characters." });
  if (m.sections.length === 0) erros.push({ campo: "sections", mensagem: "The template needs at least one section." });
  if (m.sections.length > MAXIMO_DE_SECOES) erros.push({ campo: "sections", mensagem: `The template goes over ${MAXIMO_DE_SECOES} sections.` });

  const vistos = new Set<string>();
  m.sections.forEach((s, i) => {
    if (!ID_DE_SECAO.test(s.id)) {
      erros.push({ campo: `sections.${i}.id`, mensagem: "Section identifier: lowercase letters, numbers and _ (must start with a letter)." });
    } else if (vistos.has(s.id)) {
      erros.push({ campo: `sections.${i}.id`, mensagem: `Repeated section identifier: ${s.id}.` });
    }
    vistos.add(s.id);
    if (s.title.trim().length === 0 || s.title.length > 120) {
      erros.push({ campo: `sections.${i}.title`, mensagem: "The section title must be 1 to 120 characters long." });
    }
    if (s.body.trim().length === 0 || s.body.length > 20000) {
      erros.push({ campo: `sections.${i}.body`, mensagem: "The section text must be 1 to 20,000 characters long." });
      return;
    }
    const aberturas = (s.body.match(/\{\{/g) ?? []).length;
    const variaveis = extrairVariaveis(s.body);
    const completas = (s.body.match(/\{\{[a-zA-Z0-9_.]+\}\}/g) ?? []).length;
    if (aberturas !== completas) {
      erros.push({ campo: `sections.${i}.body`, mensagem: "There's an unclosed variable, or an invalid character, between {{ and }}." });
    } else if (variaveis.some((v) => v.split(".").some((seg) => SEGMENTOS_PROIBIDOS.has(seg) || seg.length === 0))) {
      erros.push({ campo: `sections.${i}.body`, mensagem: "Variable name not allowed." });
    }
  });

  const ordem = [...m.sectionOrder].sort().join("|");
  const ids = m.sections.map((s) => s.id).sort().join("|");
  if (ordem !== ids) erros.push({ campo: "sectionOrder", mensagem: "The section order doesn't match the template's sections." });

  return erros;
}

export function slugDaEmpresa(nome: string): string {
  const base = nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 51);
  return `empresa_${base || "modelo"}`;
}
