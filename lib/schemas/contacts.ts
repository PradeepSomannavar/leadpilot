/** Zod schemas for `/api/v1/contacts/*` endpoints (EPIC-05 waves 1, 2, 8). */
import { z } from "zod";

import { normalizarTag, normalizarTags } from "@/lib/contacts/tag-normalizada";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  MAXIMO_DE_ETIQUETAS_NO_FILTRO,
  MODOS_DE_ETIQUETA,
} from "@/lib/inbox/marcador-da-conversa";
import { isValidCpf, PAIS_PADRAO, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";

export const PHONE_REGEX = /^\+\d{8,15}$/;

export const CONTACT_TIPOS = ["cliente", "fornecedor"] as const;
export const contactTypeSchema = z.enum(CONTACT_TIPOS);
export type ContactType = z.infer<typeof contactTypeSchema>;

const CUSTOM_FIELDS_MAX_BYTES = 32_768;

const customFieldsSchema = z
  .record(z.string().min(1).max(80), z.unknown())
  .refine((value) => JSON.stringify(value).length <= CUSTOM_FIELDS_MAX_BYTES, {
    message: "Campos personalizados excedem o limite de 32 KB",
  });

export { isValidCpf };

export const contactCreateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  display_name: z.string().min(1).max(200).optional(),
  email: z.string().email().optional(),
  phone_number: z
    .string()
    .regex(PHONE_REGEX, "Phone must be in E.164 format (+14155550100)")
    .optional(),
  cpf: z.string().refine(isValidCpf, "invalid CPF").optional(),
  birthdate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  zip_code: z.string().max(16).optional().nullable(),
  street: z.string().max(300).optional().nullable(),
  number: z.string().max(40).optional().nullable(),
  complement: z.string().max(120).optional().nullable(),
  district: z.string().max(120).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  state: z.string().max(2, "State with 2 letters (e.g.: SP)").optional().nullable(),
  contact_type: contactTypeSchema.optional(),
  tags: z.array(z.string()).transform(normalizarTags).optional(),
  source: z.string().min(1).default("manual"),
  source_metadata: z.record(z.string(), z.unknown()).optional(),
  consent: z.record(z.string(), z.unknown()).optional(),
  custom_fields: customFieldsSchema.optional(),
});
export type ContactCreate = z.infer<typeof contactCreateSchema>;

export const TIPOS_DE_TELEFONE = ["fixo", "celular", "outro"] as const;
export const WHATSAPP_DO_TELEFONE = ["sim", "nao", "nao_sei"] as const;
export const telefoneTipoSchema = z.enum(TIPOS_DE_TELEFONE);
export const telefoneWhatsappSchema = z.enum(WHATSAPP_DO_TELEFONE);
export type TelefoneTipo = z.infer<typeof telefoneTipoSchema>;
export type TelefoneWhatsapp = z.infer<typeof telefoneWhatsappSchema>;

export const contactPatchSchema = contactCreateSchema.partial().extend({
  source: z.string().min(1).optional(),
  phone_type: telefoneTipoSchema.optional(),
  phone_whatsapp: telefoneWhatsappSchema.optional(),
});
export type ContactPatch = z.infer<typeof contactPatchSchema>;

export const telefoneExtraCreateSchema = z.object({
  phone_number: z.string().trim().min(1).max(40),
  type: telefoneTipoSchema.optional(),
  whatsapp: telefoneWhatsappSchema.optional(),
  label: z.string().trim().max(60).optional(),
});
export type TelefoneExtraCreate = z.infer<typeof telefoneExtraCreateSchema>;

export const telefoneExtraPatchSchema = z
  .object({
    type: telefoneTipoSchema.optional(),
    whatsapp: telefoneWhatsappSchema.optional(),
    label: z.string().trim().max(60).nullable().optional(),
  })
  .refine((valueLocal) => Object.values(valueLocal).some((v) => v !== undefined), {
    message: "Enter at least one field to update.",
  });
export type TelefoneExtraPatch = z.infer<typeof telefoneExtraPatchSchema>;

export function contactCreateSchemaDoPais(profile: PerfilDoPais) {
  return contactCreateSchema.extend({
    cpf: z
      .string()
      .refine(profile.documento.valida, profile.documento.mensagemInvalido)
      .optional(),
    phone_number: phoneOfCountry(profile),
  });
}

const DDD_BR = /^[1-9][0-9]$/;

function phoneNationalE164(valueLocal2: string): string | null {
  const digits = valueLocal2.replace(/\D/g, "");
  const national =
    (digits.length === 12 || digits.length === 13) && digits.startsWith("55")
      ? digits.slice(2)
      : digits;
  if (national.length !== 10 && national.length !== 11) return null;
  if (!DDD_BR.test(national.slice(0, 2))) return null;
  return `+55${national}`;
}

function phoneOfCountry(profileLocal: PerfilDoPais) {
  const brazilian = profileLocal.codigo === PAIS_PADRAO;
  return z
    .string()
    .transform((valueLocal3) => (brazilian ? normalizePhoneBR(valueLocal3) : valueLocal3))
    .refine((valueLocal4) => PHONE_REGEX.test(valueLocal4), { message: mensagemDoTelefone(profileLocal) })
    .optional();
}

function normalizePhoneBR(valueLocal5: string): string {
  if (PHONE_REGEX.test(valueLocal5)) return valueLocal5;
  if (valueLocal5.trim().startsWith("+")) return `+${valueLocal5.trim().slice(1).replace(/[\s().-]/g, "")}`;
  return phoneNationalE164(valueLocal5) ?? valueLocal5;
}

export function mensagemDoTelefone(profileLocal2: PerfilDoPais, language: Idioma = "en"): string {
  if (profileLocal2.codigo !== PAIS_PADRAO) {
    return traduzir("Phone must be in E.164 format ({exemplo})", language).replace(
      "{exemplo}",
      profileLocal2.telefoneExemplo,
    );
  }
  const exampleNational = profileLocal2.telefoneExemplo.replace(/^\+55/, "");
  return traduzir(
    "Phone must have area code + number (e.g.: {exemplo}) or the E.164 format ({exemploE164})",
    language,
  )
    .replace("{exemplo}", exampleNational)
    .replace("{exemploE164}", profileLocal2.telefoneExemplo);
}

export function contactPatchSchemaDoPais(profileLocal3: PerfilDoPais) {
  return contactPatchSchema.extend({
    cpf: z
      .string()
      .refine(profileLocal3.documento.valida, profileLocal3.documento.mensagemInvalido)
      .optional(),
    phone_number: phoneOfCountry(profileLocal3).or(z.null()),
  });
}

export const CONTACT_ORDER_BY = [
  "last_activity_at",
  "created_at",
  "display_name",
  "email",
  "phone_number",
] as const;

export const contactListQuerySchema = z.object({
  search: z.string().optional(),
  tag: z
    .union([
      z.string().transform(normalizarTag),
      z.array(z.string().transform(normalizarTag)).max(MAXIMO_DE_ETIQUETAS_NO_FILTRO),
    ])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      const list = Array.isArray(v) ? v : [v];
      return list.length > 0 ? list : undefined;
    }),
  modo: z.enum(MODOS_DE_ETIQUETA).optional(),
  source: z.string().optional(),
  pessoais: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((v) => v === true || v === "true"),
  blocked: z.enum(["yes", "no"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  order_by: z.enum(CONTACT_ORDER_BY).default("last_activity_at"),
  order_dir: z.enum(["asc", "desc"]).default("desc"),
});
export type ContactListQuery = z.output<typeof contactListQuerySchema>;
export type ContactListQueryParams = z.input<typeof contactListQuerySchema>;
export type ContactOrderBy = (typeof CONTACT_ORDER_BY)[number];

export const lgpdAnonymizeSchema = z.object({
  contact_id: z.string().uuid(),
  justification: z.string().min(10).max(1000),
});
export type LgpdAnonymizeInput = z.infer<typeof lgpdAnonymizeSchema>;

export const contactsMergeSchema = z
  .object({
    primary_contact_id: z.string().uuid(),
    secondary_contact_ids: z.array(z.string().uuid()).min(1).max(20),
  })
  .refine((v) => !v.secondary_contact_ids.includes(v.primary_contact_id), {
    message: "The main contact can't be among the ones being merged.",
    path: ["secondary_contact_ids"],
  })
  .refine((v) => new Set(v.secondary_contact_ids).size === v.secondary_contact_ids.length, {
    message: "Repeated contact in the selection.",
    path: ["secondary_contact_ids"],
  });
export type ContactsMergeInput = z.infer<typeof contactsMergeSchema>;

export const contactsDismissDuplicateSchema = z
  .object({
    contact_ids: z.array(z.string().uuid()).length(2),
  })
  .refine((v) => v.contact_ids[0]?.toLowerCase() !== v.contact_ids[1]?.toLowerCase(), {
    message: "The two contacts must be different.",
    path: ["contact_ids"],
  });
export type ContactsDismissDuplicateInput = z.infer<typeof contactsDismissDuplicateSchema>;

export const bulkContactActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("tag"),
    ids: z.array(z.string().uuid()).min(1),
    op: z.enum(["add", "remove"]),
    tag: z.string().trim().min(1).max(40),
  }),
  z.object({
    action: z.literal("carteira"),
    ids: z.array(z.string().uuid()).min(1),
    dono_user_id: z.string().uuid().nullable(),
    origem: z.enum(["manual", "importacao", "atribuicao_automatica"]).optional(),
  }),
  z.object({
    action: z.literal("custom-field"),
    ids: z.array(z.string().uuid()).min(1),
    chave: z.string().trim().min(1).max(80),
    valor: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
  }),
]);

export type BulkContactActionInput = z.infer<typeof bulkContactActionSchema>;
