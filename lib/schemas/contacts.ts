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

/** O TIPO DO CONTATO (issue 3005, fatia 1): cliente (padrão) ou fornecedor. */
export const CONTACT_TIPOS = ["cliente", "fornecedor"] as const;
export const contactTypeSchema = z.enum(CONTACT_TIPOS);
export type ContactType = z.infer<typeof contactTypeSchema>;

/**
 * Teto de 32 KB no jsonb inteiro. O CHECK do banco só garante que é OBJETO —
 * sem limite de tamanho, um cliente da API escreveria megabytes numa coluna que …
 */
const CUSTOM_FIELDS_MAX_BYTES = 32_768;

const customFieldsSchema = z
  .record(z.string().min(1).max(80), z.unknown())
  .refine((value) => JSON.stringify(value).length <= CUSTOM_FIELDS_MAX_BYTES, {
    message: "Campos personalizados excedem o limite de 32 KB",
  });

/**
 * O mod-11 da Receita Federal mora no PERFIL do país
 * (`lib/legal/perfil-do-pais.ts`), porque é ele quem responde pelo documento do …
 */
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
  // Endereço da pessoa física (issue 3494): os mesmos campos que entrega e
  // cobrança precisam, espelhando `companies`.
  zip_code: z.string().max(16).optional().nullable(),
  street: z.string().max(300).optional().nullable(),
  number: z.string().max(40).optional().nullable(),
  complement: z.string().max(120).optional().nullable(),
  district: z.string().max(120).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  state: z.string().max(2, "State with 2 letters (e.g.: SP)").optional().nullable(),
  // O papel do contato (issue 3005): ausente = o default do BANCO ('cliente'),
  // e por isso `contactPatchSchema` também o deixa opcional — um PATCH que só …
  contact_type: contactTypeSchema.optional(),
  // O marcador nasce em caixa baixa, pela MESMA regra da tag de conversa: o
  // "VIP" gravado verbatim não casava com o filtro `?tag=vip` (issue #1224).
  tags: z.array(z.string()).transform(normalizarTags).optional(),
  source: z.string().min(1).default("manual"),
  source_metadata: z.record(z.string(), z.unknown()).optional(),
  consent: z.record(z.string(), z.unknown()).optional(),
  custom_fields: customFieldsSchema.optional(),
});
export type ContactCreate = z.infer<typeof contactCreateSchema>;

/**
 * Tipo e WhatsApp de um número (Spec 31, B2). Os mesmos vocabulários do banco
 * (`contacts_phone_type_check`, `contacts_phone_whatsapp_check`, e os da tabela …
 */
export const TIPOS_DE_TELEFONE = ["fixo", "celular", "outro"] as const;
export const WHATSAPP_DO_TELEFONE = ["sim", "nao", "nao_sei"] as const;
export const telefoneTipoSchema = z.enum(TIPOS_DE_TELEFONE);
export const telefoneWhatsappSchema = z.enum(WHATSAPP_DO_TELEFONE);
export type TelefoneTipo = z.infer<typeof telefoneTipoSchema>;
export type TelefoneWhatsapp = z.infer<typeof telefoneWhatsappSchema>;

export const contactPatchSchema = contactCreateSchema.partial().extend({
  source: z.string().min(1).optional(),
  // Tipo e WhatsApp do telefone PRINCIPAL. Ausente = a coluna fica como está.
  phone_type: telefoneTipoSchema.optional(),
  phone_whatsapp: telefoneWhatsappSchema.optional(),
});
export type ContactPatch = z.infer<typeof contactPatchSchema>;

/** Telefone extra da ficha (Spec 31, B2): `POST /api/v1/contacts/{id}/phones`. */
export const telefoneExtraCreateSchema = z.object({
  phone_number: z.string().trim().min(1).max(40),
  type: telefoneTipoSchema.optional(),
  whatsapp: telefoneWhatsappSchema.optional(),
  label: z.string().trim().max(60).optional(),
});
export type TelefoneExtraCreate = z.infer<typeof telefoneExtraCreateSchema>;

/**
 * `PATCH /api/v1/contacts/{id}/phones/{phoneId}`: pelo menos um campo. O número
 * do extra não muda aqui (para trocar, remove-se e adiciona-se). `label:
 */
export const telefoneExtraPatchSchema = z
  .object({
    type: telefoneTipoSchema.optional(),
    whatsapp: telefoneWhatsappSchema.optional(),
    label: z.string().trim().max(60).nullable().optional(),
  })
  .refine((valor) => Object.values(valor).some((v) => v !== undefined), {
    message: "Enter at least one field to update.",
  });
export type TelefoneExtraPatch = z.infer<typeof telefoneExtraPatchSchema>;

/** O documento do titular vem do PERFIL DO PAÍS da organização (issue #1033). */
export function contactCreateSchemaDoPais(perfil: PerfilDoPais) {
  return contactCreateSchema.extend({
    cpf: z
      .string()
      .refine(perfil.documento.valida, perfil.documento.mensagemInvalido)
      .optional(),
    phone_number: telefoneDoPais(perfil),
  });
}

/** O TELEFONE NACIONAL DA ORGANIZAÇÃO BRASILEIRA (#3301). */
const DDD_BR = /^[1-9][0-9]$/;

/** DDD + número (8 ou 9 dígitos, com ou sem máscara) → E.164 com `+55`; `null` fora disso. */
function telefoneNacionalE164(valor: string): string | null {
  const digitos = valor.replace(/\D/g, "");
  // 12 ou 13 dígitos COM o DDI na frente é o caso de quem colou o número
  // completo e esqueceu o `+` (a issue #3301 pede os dois formatos).
  const nacional =
    (digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")
      ? digitos.slice(2)
      : digitos;
  if (nacional.length !== 10 && nacional.length !== 11) return null;
  if (!DDD_BR.test(nacional.slice(0, 2))) return null;
  return `+55${nacional}`;
}

/** A régua do telefone DA ORGANIZAÇÃO. */
function telefoneDoPais(perfil: PerfilDoPais) {
  const brasileiro = perfil.codigo === PAIS_PADRAO;
  return z
    .string()
    .transform((valor) => (brasileiro ? normalizarTelefoneBR(valor) : valor))
    .refine((valor) => PHONE_REGEX.test(valor), { message: mensagemDoTelefone(perfil) })
    .optional();
}

/** O que já é E.164 passa intacto; o nacional brasileiro ganha o `+55`. O resto segue para o `refine` recusar. */
function normalizarTelefoneBR(valor: string): string {
  if (PHONE_REGEX.test(valor)) return valor;
  // Quem escreveu o `+` declarou o DDI: `+1 (415) 555-1234` é os Estados
  // Unidos, e a régua nacional o leria como DDD 14 + celular — `+5514155551234` …
  if (valor.trim().startsWith("+")) return `+${valor.trim().slice(1).replace(/[\s().-]/g, "")}`;
  return telefoneNacionalE164(valor) ?? valor;
}

/** A frase que ensina o formato, por país. */
export function mensagemDoTelefone(perfil: PerfilDoPais, idioma: Idioma = "en"): string {
  // #4242, item 1: a frase é a MESMA nos dois lados (schema e API), e passa pelo
  // dicionário para a interface de quem opera em espanhol não receber português.
  if (perfil.codigo !== PAIS_PADRAO) {
    return traduzir("Phone must be in E.164 format ({exemplo})", idioma).replace(
      "{exemplo}",
      perfil.telefoneExemplo,
    );
  }
  const exemploNacional = perfil.telefoneExemplo.replace(/^\+55/, "");
  return traduzir(
    "Phone must have area code + number (e.g.: {exemplo}) or the E.164 format ({exemploE164})",
    idioma,
  )
    .replace("{exemplo}", exemploNacional)
    .replace("{exemploE164}", perfil.telefoneExemplo);
}

/** O mesmo, para o PATCH (`app/api/v1/contacts/[id]/route.ts`). */
export function contactPatchSchemaDoPais(perfil: PerfilDoPais) {
  return contactPatchSchema.extend({
    cpf: z
      .string()
      .refine(perfil.documento.valida, perfil.documento.mensagemInvalido)
      .optional(),
    phone_number: telefoneDoPais(perfil).or(z.null()),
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
  // O filtro normaliza pelo MESMO caminho da escrita: `?tag=VIP` acha o que a
  // ficha gravou como "vip" (issue #1224).
  tag: z
    .union([
      z.string().transform(normalizarTag),
      z.array(z.string().transform(normalizarTag)).max(MAXIMO_DE_ETIQUETAS_NO_FILTRO),
    ])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      const lista = Array.isArray(v) ? v : [v];
      // Lista VAZIA vira `undefined`, e não `[]` — mesma razão do schema do
      // Inbox:
      return lista.length > 0 ? lista : undefined;
    }),
  /**
   * E ou OU entre as etiquetas escolhidas (#1274). `e` é o padrão — e é o que
   * uma etiqueta só já significava, logo o parâmetro só importa havendo duas.
   */
  modo: z.enum(MODOS_DE_ETIQUETA).optional(),
  source: z.string().optional(),
  /** Só pessoais / esconder pessoais (spec 21, etapa 13). */
  pessoais: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((v) => v === true || v === "true"),
  /** A LISTA DE QUEM PEDIU PARA NÃO SER INCOMODADO. */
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

/** Juntar contatos duplicados. */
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

/** POST /api/v1/contacts/duplicates/dismiss — "Não são a mesma empresa" (Spec 31, PR A). */
export const contactsDismissDuplicateSchema = z
  .object({
    contact_ids: z.array(z.string().uuid()).length(2),
  })
  .refine((v) => v.contact_ids[0]?.toLowerCase() !== v.contact_ids[1]?.toLowerCase(), {
    message: "The two contacts must be different.",
    path: ["contact_ids"],
  });
export type ContactsDismissDuplicateInput = z.infer<typeof contactsDismissDuplicateSchema>;

/** POST /api/v1/contacts/bulk — as ações em lote da tela de Contatos (#2484, fatia F3). */
export const bulkContactActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("tag"),
    ids: z.array(z.string().uuid()).min(1),
    op: z.enum(["add", "remove"]),
    // Normalizada no MESMO caminho da escrita (`normalizarTags`), e o PATCH
    // re-normaliza:
    tag: z.string().trim().min(1).max(40),
  }),
  z.object({
    action: z.literal("carteira"),
    ids: z.array(z.string().uuid()).min(1),
    /** `null` tira o cliente da carteira — mesmo contrato da rota individual. */
    dono_user_id: z.string().uuid().nullable(),
    origem: z.enum(["manual", "importacao", "atribuicao_automatica"]).optional(),
  }),
  z.object({
    action: z.literal("custom-field"),
    ids: z.array(z.string().uuid()).min(1),
    chave: z.string().trim().min(1).max(80),
    /** `null` apaga a chave; os demais campos do contato permanecem (MERGE). */
    valor: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
  }),
]);

export type BulkContactActionInput = z.infer<typeof bulkContactActionSchema>;
