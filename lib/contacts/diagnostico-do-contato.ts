import { z } from "zod";

import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { formatCnpj, normalizeCnpj } from "@/lib/crm-b2b/normalize";
import { aplicarLinksAlterados, type LinksDoContato } from "@/lib/leads/links-de-contato";

export const DIAGNOSTIC_KEYS = {
  segmento: "segmento",
  cnpj: "documento_cnpj",
  resumo: "diag_resumo",
  oferta: "diag_oferta",
  observacoes: "diag_observacoes",
  por: "diag_por",
  em: "diag_em",
} as const;

export const TEXT_FIELDS = ["segmento", "cnpj", "resumo", "oferta", "observacoes"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];

const FIELDS_THAT_DEFINE_A_AUTHORSHIP: readonly TextField[] = ["resumo", "oferta"];

export const DIAGNOSTIC_LIMIT = {
  segmento: 120,
  cnpj: 18,
  resumo: 4000,
  oferta: 2000,
  observacoes: 4000,
} as const satisfies Record<TextField, number>;

export const AUTHOR_TYPES = ["agente", "usuario"] as const;
export type AuthorType = (typeof AUTHOR_TYPES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const authorshipSchema = z
  .string()
  .max(80)
  .refine((v) => {
    const [typeLocal, id, ...rest] = v.split(":");
    return (
      rest.length === 0 &&
      (AUTHOR_TYPES as readonly string[]).includes(typeLocal ?? "") &&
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
  .max(DIAGNOSTIC_LIMIT.cnpj)
  .transform((v, ctx) => {
    const normalized = normalizeCnpj(v.trim());
    if (!normalized) {
      ctx.addIssue({ code: "custom", message: "Invalid tax ID (CNPJ)." });
      return z.NEVER;
    }
    return normalized;
  });

export const diagnosticSchema = z.object({
  segmento: text(DIAGNOSTIC_LIMIT.segmento).optional(),
  cnpj: cnpjSchema.optional(),
  resumo: text(DIAGNOSTIC_LIMIT.resumo).optional(),
  oferta: text(DIAGNOSTIC_LIMIT.oferta).optional(),
  observacoes: text(DIAGNOSTIC_LIMIT.observacoes).optional(),
  por: authorshipSchema.optional(),
  em: z.iso.datetime({ offset: true }).optional(),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;

export type DiagnosticTexts = Record<TextField, string>;

export function readDiagnostic(
  customFields: Record<string, unknown> | null | undefined,
): Diagnostic {
  const output: Diagnostic = {};
  const shapeLocal = diagnosticSchema.shape;
  for (const field of Object.keys(DIAGNOSTIC_KEYS) as (keyof typeof DIAGNOSTIC_KEYS)[]) {
    const raw = customFields?.[DIAGNOSTIC_KEYS[field]];
    if (raw === undefined || raw === null) continue;
    const read = shapeLocal[field].safeParse(raw);
    if (read.success && read.data !== undefined) {
      (output as Record<string, unknown>)[field] = read.data;
    }
  }
  return output;
}

export function diagnosticTexts(diagnosis: Diagnostic): DiagnosticTexts {
  return {
    segmento: diagnosis.segmento ?? "",
    cnpj: diagnosis.cnpj ? formatCnpj(diagnosis.cnpj) : "",
    resumo: diagnosis.resumo ?? "",
    oferta: diagnosis.oferta ?? "",
    observacoes: diagnosis.observacoes ?? "",
  };
}

export function invalidCnpj(value: string): boolean {
  const clean = value.trim();
  return clean !== "" && normalizeCnpj(clean) === null;
}

export function emptyDiagnostic(diagnosisLocal: Diagnostic): boolean {
  return TEXT_FIELDS.every((fieldLocal) => !diagnosisLocal[fieldLocal]);
}

export interface Authorship {
  tipo: AuthorType;
  id: string;
}

export function diagnosticAuthorship(diagnosisLocal2: Diagnostic): Authorship | null {
  if (!diagnosisLocal2.por) return null;
  const [typeLocal2, id] = diagnosisLocal2.por.split(":") as [AuthorType, string];
  return { tipo: typeLocal2, id };
}

export function writtenByAI(diagnosisLocal3: Diagnostic): boolean {
  return diagnosticAuthorship(diagnosisLocal3)?.tipo === "agente";
}

export function agentAuthorship(agentId: string): string {
  return `agente:${agentId}`;
}

export function userAuthorship(userId: string): string {
  return `usuario:${userId}`;
}

function valueToSave(fieldLocal2: TextField, textTyped: string): string | null {
  const cleanLocal = textTyped.trim();
  if (!cleanLocal) return null;
  if (fieldLocal2 === "cnpj") return normalizeCnpj(cleanLocal);
  return cleanLocal.slice(0, DIAGNOSTIC_LIMIT[fieldLocal2]);
}

export function applyDiagnostic(
  customFields: Record<string, unknown> | null | undefined,
  initial: DiagnosticTexts,
  edited: DiagnosticTexts,
  author: string,
  now: Date = new Date(),
): Record<string, unknown> {
  const outputLocal: Record<string, unknown> = { ...(customFields ?? {}) };
  let changedAuthorship = false;

  for (const fieldLocal3 of TEXT_FIELDS) {
    if (edited[fieldLocal3].trim() === initial[fieldLocal3].trim()) continue;
    const key = DIAGNOSTIC_KEYS[fieldLocal3];
    if (fieldLocal3 === "cnpj" && invalidCnpj(edited.cnpj)) continue;
    const valueLocal = valueToSave(fieldLocal3, edited[fieldLocal3]);
    if (valueLocal === null) delete outputLocal[key];
    else outputLocal[key] = valueLocal;
    if (FIELDS_THAT_DEFINE_A_AUTHORSHIP.includes(fieldLocal3)) changedAuthorship = true;
  }

  if (changedAuthorship) {
    const hasDiagnosis = FIELDS_THAT_DEFINE_A_AUTHORSHIP.some(
      (fieldLocal4) => typeof outputLocal[DIAGNOSTIC_KEYS[fieldLocal4]] === "string",
    );
    if (hasDiagnosis) {
      outputLocal[DIAGNOSTIC_KEYS.por] = author;
      outputLocal[DIAGNOSTIC_KEYS.em] = now.toISOString();
    } else {
      delete outputLocal[DIAGNOSTIC_KEYS.por];
      delete outputLocal[DIAGNOSTIC_KEYS.em];
    }
  }
  return outputLocal;
}

export function newContactSegment(
  category: string | null | undefined,
  keysOfOrganization: Iterable<string> = [],
): Record<string, string> {
  for (const keyLocal of keysOfOrganization) {
    if (keyLocal === DIAGNOSTIC_KEYS.segmento) return {};
  }
  const truncated = (category ?? "").trim().slice(0, DIAGNOSTIC_LIMIT.segmento);
  const readLocal = diagnosticSchema.shape.segmento.safeParse(truncated);
  return readLocal.success && readLocal.data ? { [DIAGNOSTIC_KEYS.segmento]: readLocal.data } : {};
}

export function canEditDiagnostic(
  contact: { is_anonymized?: boolean | null },
  user: { support?: { access_mode?: string | null } | null },
  role: string | null | undefined,
): boolean {
  if (contact.is_anonymized) return false;
  if (user.support?.access_mode === "support_readonly") return false;
  const rank = role ? (ROLE_RANK[role as Role] ?? 0) : 0;
  return rank >= ROLE_RANK.agent;
}

export interface TabEdit {
  inicial: DiagnosticTexts;
  editado: DiagnosticTexts;
  linksIniciais: LinksDoContato;
  linksEditados: LinksDoContato;
  autor: string;
  agora?: Date;
}

export function tabWrite(
  reread: Record<string, unknown> | null | undefined,
  editing: TabEdit,
): Record<string, unknown> {
  const withLinks = aplicarLinksAlterados(reread, editing.linksIniciais, editing.linksEditados);
  return applyDiagnostic(withLinks, editing.inicial, editing.editado, editing.autor, editing.agora);
}
