/**
 * O DIAGNÓSTICO DA EMPRESA na ficha do contato: segmento, CNPJ, o que a equipe
 * (ou a IA) levantou e a oferta sugerida.
 */
import { z } from "zod";

import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { formatCnpj, normalizeCnpj } from "@/lib/crm-b2b/normalize";
import { aplicarLinksAlterados, type LinksDoContato } from "@/lib/leads/links-de-contato";

export const CHAVES_DO_DIAGNOSTICO = {
  segmento: "segmento",
  cnpj: "documento_cnpj",
  resumo: "diag_resumo",
  oferta: "diag_oferta",
  observacoes: "diag_observacoes",
  por: "diag_por",
  em: "diag_em",
} as const;

/** Os campos de texto que a tela edita. Autoria e data não são digitadas. */
export const CAMPOS_DE_TEXTO = ["segmento", "cnpj", "resumo", "oferta", "observacoes"] as const;
export type CampoDeTexto = (typeof CAMPOS_DE_TEXTO)[number];

/**
 * Só o diagnóstico propriamente dito muda a AUTORIA. A observação é recado da
 * equipe:
 */
const CAMPOS_QUE_DEFINEM_A_AUTORIA: readonly CampoDeTexto[] = ["resumo", "oferta"];

export const TETO_DO_DIAGNOSTICO = {
  segmento: 120,
  cnpj: 18,
  resumo: 4000,
  oferta: 2000,
  observacoes: 4000,
} as const satisfies Record<CampoDeTexto, number>;

/** Quem escreveu o diagnóstico: `agente:<uuid>` ou `usuario:<uuid>`. */
export const TIPOS_DE_AUTOR = ["agente", "usuario"] as const;
export type TipoDeAutor = (typeof TIPOS_DE_AUTOR)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const autoriaSchema = z
  .string()
  .max(80)
  .refine((v) => {
    const [tipo, id, ...resto] = v.split(":");
    return (
      resto.length === 0 &&
      (TIPOS_DE_AUTOR as readonly string[]).includes(tipo ?? "") &&
      UUID.test(id ?? "")
    );
  });

function texto(teto: number) {
  return z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(teto));
}

/** CNPJ com ou sem máscara, numérico ou alfanumérico; guardado sem máscara. */
export const cnpjSchema = z
  .string()
  .max(TETO_DO_DIAGNOSTICO.cnpj)
  .transform((v, ctx) => {
    const normalizado = normalizeCnpj(v.trim());
    if (!normalizado) {
      ctx.addIssue({ code: "custom", message: "Invalid tax ID (CNPJ)." });
      return z.NEVER;
    }
    return normalizado;
  });

/**
 * O formato de cada chave. É o que a leitura aceita e o que uma escrita por
 * outro caminho (a ferramenta do agente) precisa validar antes de gravar.
 */
export const diagnosticoSchema = z.object({
  segmento: texto(TETO_DO_DIAGNOSTICO.segmento).optional(),
  cnpj: cnpjSchema.optional(),
  resumo: texto(TETO_DO_DIAGNOSTICO.resumo).optional(),
  oferta: texto(TETO_DO_DIAGNOSTICO.oferta).optional(),
  observacoes: texto(TETO_DO_DIAGNOSTICO.observacoes).optional(),
  por: autoriaSchema.optional(),
  em: z.iso.datetime({ offset: true }).optional(),
});
export type Diagnostico = z.infer<typeof diagnosticoSchema>;

/** O que a tela edita: um texto por campo, vazio quando não há valor legível. */
export type TextosDoDiagnostico = Record<CampoDeTexto, string>;

/**
 * Lê o diagnóstico de um `custom_fields`. Nunca lança: cada chave é conferida
 * sozinha, e o valor fora do formato (de um campo homônimo da organização, ou …
 */
export function lerDiagnostico(
  customFields: Record<string, unknown> | null | undefined,
): Diagnostico {
  const saida: Diagnostico = {};
  const forma = diagnosticoSchema.shape;
  for (const campo of Object.keys(CHAVES_DO_DIAGNOSTICO) as (keyof typeof CHAVES_DO_DIAGNOSTICO)[]) {
    const bruto = customFields?.[CHAVES_DO_DIAGNOSTICO[campo]];
    if (bruto === undefined || bruto === null) continue;
    const lido = forma[campo].safeParse(bruto);
    if (lido.success && lido.data !== undefined) {
      (saida as Record<string, unknown>)[campo] = lido.data;
    }
  }
  return saida;
}

/** Os textos que o formulário começa mostrando. O CNPJ vem com máscara. */
export function textosDoDiagnostico(diagnostico: Diagnostico): TextosDoDiagnostico {
  return {
    segmento: diagnostico.segmento ?? "",
    cnpj: diagnostico.cnpj ? formatCnpj(diagnostico.cnpj) : "",
    resumo: diagnostico.resumo ?? "",
    oferta: diagnostico.oferta ?? "",
    observacoes: diagnostico.observacoes ?? "",
  };
}

/** O CNPJ digitado é recusado? Vazio não é erro: é "sem CNPJ". */
export function cnpjInvalido(valor: string): boolean {
  const limpo = valor.trim();
  return limpo !== "" && normalizeCnpj(limpo) === null;
}

/** O diagnóstico tem algum conteúdo para mostrar? */
export function diagnosticoVazio(diagnostico: Diagnostico): boolean {
  return CAMPOS_DE_TEXTO.every((campo) => !diagnostico[campo]);
}

export interface Autoria {
  tipo: TipoDeAutor;
  id: string;
}

export function autoriaDoDiagnostico(diagnostico: Diagnostico): Autoria | null {
  if (!diagnostico.por) return null;
  const [tipo, id] = diagnostico.por.split(":") as [TipoDeAutor, string];
  return { tipo, id };
}

/** O selo "Escrito pela IA": o diagnóstico foi gravado por um agente. */
export function escritoPelaIA(diagnostico: Diagnostico): boolean {
  return autoriaDoDiagnostico(diagnostico)?.tipo === "agente";
}

export function autoriaDoAgente(agentId: string): string {
  return `agente:${agentId}`;
}

export function autoriaDoUsuario(userId: string): string {
  return `usuario:${userId}`;
}

function valorParaGravar(campo: CampoDeTexto, textoDigitado: string): string | null {
  const limpo = textoDigitado.trim();
  if (!limpo) return null;
  if (campo === "cnpj") return normalizeCnpj(limpo);
  return limpo.slice(0, TETO_DO_DIAGNOSTICO[campo]);
}

/** O `custom_fields` NOVO, para o PATCH que substitui o objeto inteiro. */
export function aplicarDiagnostico(
  customFields: Record<string, unknown> | null | undefined,
  inicial: TextosDoDiagnostico,
  editado: TextosDoDiagnostico,
  autor: string,
  agora: Date = new Date(),
): Record<string, unknown> {
  const saida: Record<string, unknown> = { ...(customFields ?? {}) };
  let mudouAutoria = false;

  for (const campo of CAMPOS_DE_TEXTO) {
    if (editado[campo].trim() === inicial[campo].trim()) continue;
    const chave = CHAVES_DO_DIAGNOSTICO[campo];
    if (campo === "cnpj" && cnpjInvalido(editado.cnpj)) continue;
    const valor = valorParaGravar(campo, editado[campo]);
    if (valor === null) delete saida[chave];
    else saida[chave] = valor;
    if (CAMPOS_QUE_DEFINEM_A_AUTORIA.includes(campo)) mudouAutoria = true;
  }

  if (mudouAutoria) {
    const temDiagnostico = CAMPOS_QUE_DEFINEM_A_AUTORIA.some(
      (campo) => typeof saida[CHAVES_DO_DIAGNOSTICO[campo]] === "string",
    );
    if (temDiagnostico) {
      saida[CHAVES_DO_DIAGNOSTICO.por] = autor;
      saida[CHAVES_DO_DIAGNOSTICO.em] = agora.toISOString();
    } else {
      delete saida[CHAVES_DO_DIAGNOSTICO.por];
      delete saida[CHAVES_DO_DIAGNOSTICO.em];
    }
  }
  return saida;
}

/**
 * O segmento com que o contato NASCE pela prospecção: a categoria do Google
 * Maps (ou da planilha).
 */
export function segmentoDoContatoNovo(
  categoria: string | null | undefined,
  chavesDaOrganizacao: Iterable<string> = [],
): Record<string, string> {
  for (const chave of chavesDaOrganizacao) {
    if (chave === CHAVES_DO_DIAGNOSTICO.segmento) return {};
  }
  // A categoria vem de terceiro e pode passar do teto: cortar é melhor que perder.
  const cortada = (categoria ?? "").trim().slice(0, TETO_DO_DIAGNOSTICO.segmento);
  const lido = diagnosticoSchema.shape.segmento.safeParse(cortada);
  return lido.success && lido.data ? { [CHAVES_DO_DIAGNOSTICO.segmento]: lido.data } : {};
}

/**
 * Quem EDITA a aba Diagnóstico; os demais só leem. Atendente (`agent`) ou
 * acima, fora do suporte só-leitura e com o contato não anonimizado — o mesmo …
 */
export function podeEditarDiagnostico(
  contato: { is_anonymized?: boolean | null },
  usuario: { support?: { access_mode?: string | null } | null },
  papel: string | null | undefined,
): boolean {
  if (contato.is_anonymized) return false;
  if (usuario.support?.access_mode === "support_readonly") return false;
  const rank = papel ? (ROLE_RANK[papel as Role] ?? 0) : 0;
  return rank >= ROLE_RANK.agent;
}

export interface EdicaoDaAba {
  inicial: TextosDoDiagnostico;
  editado: TextosDoDiagnostico;
  linksIniciais: LinksDoContato;
  linksEditados: LinksDoContato;
  autor: string;
  agora?: Date;
}

/**
 * O corpo do PATCH da aba: a DIFERENÇA entre o que a tela leu e o que a pessoa
 * deixou no formulário, aplicada sobre o `custom_fields` RELIDO na hora de …
 */
export function gravacaoDaAba(
  relido: Record<string, unknown> | null | undefined,
  edicao: EdicaoDaAba,
): Record<string, unknown> {
  const comLinks = aplicarLinksAlterados(relido, edicao.linksIniciais, edicao.linksEditados);
  return aplicarDiagnostico(comLinks, edicao.inicial, edicao.editado, edicao.autor, edicao.agora);
}
