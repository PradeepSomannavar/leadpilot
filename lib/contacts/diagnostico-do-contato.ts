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

export const CAMPOS_DE_TEXTO = ["segmento", "cnpj", "resumo", "oferta", "observacoes"] as const;
export type CampoDeTexto = (typeof CAMPOS_DE_TEXTO)[number];

const FIELDS_THAT_DEFINE_A_AUTHORSHIP: readonly CampoDeTexto[] = ["resumo", "oferta"];

export const TETO_DO_DIAGNOSTICO = {
  segmento: 120,
  cnpj: 18,
  resumo: 4000,
  oferta: 2000,
  observacoes: 4000,
} as const satisfies Record<CampoDeTexto, number>;

export const TIPOS_DE_AUTOR = ["agente", "usuario"] as const;
export type TipoDeAutor = (typeof TIPOS_DE_AUTOR)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const autoriaSchema = z
  .string()
  .max(80)
  .refine((v) => {
    const [typeLocal, id, ...rest] = v.split(":");
    return (
      rest.length === 0 &&
      (TIPOS_DE_AUTOR as readonly string[]).includes(typeLocal ?? "") &&
      UUID.test(id ?? "")
    );
  });

function text(limit: number) {
  return z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().min(1).max(limit));
}

export const cnpjSchema = z
  .string()
  .max(TETO_DO_DIAGNOSTICO.cnpj)
  .transform((v, ctx) => {
    const normalized = normalizeCnpj(v.trim());
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Invalid tax ID (CNPJ)." });
      return z.NEVER;
    }
    return normalized;
  });

export const diagnosticoSchema = z.object({
  segmento: text(TETO_DO_DIAGNOSTICO.segmento).optional(),
  cnpj: cnpjSchema.optional(),
  resumo: text(TETO_DO_DIAGNOSTICO.resumo).optional(),
  oferta: text(TETO_DO_DIAGNOSTICO.oferta).optional(),
  observacoes: text(TETO_DO_DIAGNOSTICO.observacoes).optional(),
  por: autoriaSchema.optional(),
  em: z.iso.datetime({ offset: true }).optional(),
});
export type Diagnostico = z.infer<typeof diagnosticoSchema>;

export type TextosDoDiagnostico = Record<CampoDeTexto, string>;

export function lerDiagnostico(
  customFields: Record<string, unknown> | null | undefined,
): Diagnostico {
  const output: Diagnostico = {};
  const shapeLocal = diagnosticoSchema.shape;
  for (const field of Object.keys(CHAVES_DO_DIAGNOSTICO) as (keyof typeof CHAVES_DO_DIAGNOSTICO)[]) {
    const raw = customFields?.[CHAVES_DO_DIAGNOSTICO[field]];
    if (raw === undefined || raw === null) continue;
    const read = shapeLocal[field].safeParse(raw);
    if (read.success && read.data !== undefined) {
      (output as Record<string, unknown>)[field] = read.data;
    }
  }
  return output;
}

export function textosDoDiagnostico(diagnosis: Diagnostico): TextosDoDiagnostico {
  return {
    segmento: diagnosis.segmento ?? "",
    cnpj: diagnosis.cnpj ? formatCnpj(diagnosis.cnpj) : "",
    resumo: diagnosis.resumo ?? "",
    oferta: diagnosis.oferta ?? "",
    observacoes: diagnosis.observacoes ?? "",
  };
}

export function cnpjInvalido(value: string): boolean {
  const clean = value.trim();
  return clean !== "" && normalizeCnpj(clean) === null;
}

export function diagnosticoVazio(diagnosisLocal: Diagnostico): boolean {
  return CAMPOS_DE_TEXTO.every((fieldLocal) => !diagnosisLocal[fieldLocal]);
}

export interface Autoria {
  tipo: TipoDeAutor;
  id: string;
}

export function autoriaDoDiagnostico(diagnosisLocal2: Diagnostico): Autoria | null {
  if (!diagnosisLocal2.por) return null;
  const [typeLocal2, id] = diagnosisLocal2.por.split(":") as [TipoDeAutor, string];
  return { tipo: typeLocal2, id };
}

export function escritoPelaIA(diagnosisLocal3: Diagnostico): boolean {
  return autoriaDoDiagnostico(diagnosisLocal3)?.tipo === "agente";
}

export function autoriaDoAgente(agentId: string): string {
  return `agente:${agentId}`;
}

export function autoriaDoUsuario(userId: string): string {
  return `usuario:${userId}`;
}

function valueToSave(fieldLocal2: CampoDeTexto, textTyped: string): string | null {
  const cleanLocal = textTyped.trim();
  if (!cleanLocal) return null;
  if (fieldLocal2 === "cnpj") return normalizeCnpj(cleanLocal);
  return cleanLocal.slice(0, TETO_DO_DIAGNOSTICO[fieldLocal2]);
}

export function aplicarDiagnostico(
  customFields: Record<string, unknown> | null | undefined,
  initial: TextosDoDiagnostico,
  edited: TextosDoDiagnostico,
  author: string,
  now: Date = new Date(),
): Record<string, unknown> {
  const outputLocal: Record<string, unknown> = { ...(customFields ?? {}) };
  let changedAuthorship = false;

  for (const fieldLocal3 of CAMPOS_DE_TEXTO) {
    if (edited[fieldLocal3].trim() === initial[fieldLocal3].trim()) continue;
    const key = CHAVES_DO_DIAGNOSTICO[fieldLocal3];
    if (fieldLocal3 === "cnpj" && cnpjInvalido(edited.cnpj)) continue;
    const valueLocal = valueToSave(fieldLocal3, edited[fieldLocal3]);
    if (valueLocal === null) delete outputLocal[key];
    else outputLocal[key] = valueLocal;
    if (FIELDS_THAT_DEFINE_A_AUTHORSHIP.includes(fieldLocal3)) changedAuthorship = true;
  }

  if (changedAuthorship) {
    const hasDiagnosis = FIELDS_THAT_DEFINE_A_AUTHORSHIP.some(
      (fieldLocal4) => typeof outputLocal[CHAVES_DO_DIAGNOSTICO[fieldLocal4]] === "string",
    );
    if (hasDiagnosis) {
      outputLocal[CHAVES_DO_DIAGNOSTICO.por] = author;
      outputLocal[CHAVES_DO_DIAGNOSTICO.em] = now.toISOString();
    } else {
      delete outputLocal[CHAVES_DO_DIAGNOSTICO.por];
      delete outputLocal[CHAVES_DO_DIAGNOSTICO.em];
    }
  }
  return outputLocal;
}

export function segmentoDoContatoNovo(
  category: string | null | undefined,
  keysOfOrganization: Iterable<string> = [],
): Record<string, string> {
  for (const keyLocal of keysOfOrganization) {
    if (keyLocal === CHAVES_DO_DIAGNOSTICO.segmento) return {};
  }
  const truncated = (category ?? "").trim().slice(0, TETO_DO_DIAGNOSTICO.segmento);
  const readLocal = diagnosticoSchema.shape.segmento.safeParse(truncated);
  return readLocal.success && readLocal.data ? { [CHAVES_DO_DIAGNOSTICO.segmento]: readLocal.data } : {};
}

export function podeEditarDiagnostico(
  contact: { is_anonymized?: boolean | null },
  user: { support?: { access_mode?: string | null } | null },
  role: string | null | undefined,
): boolean {
  if (contact.is_anonymized) return false;
  if (user.support?.access_mode === "support_readonly") return false;
  const rank = role ? (ROLE_RANK[role as Role] ?? 0) : 0;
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

export function gravacaoDaAba(
  reread: Record<string, unknown> | null | undefined,
  editing: EdicaoDaAba,
): Record<string, unknown> {
  const withLinks = aplicarLinksAlterados(reread, editing.linksIniciais, editing.linksEditados);
  return aplicarDiagnostico(withLinks, editing.inicial, editing.editado, editing.autor, editing.agora);
}
