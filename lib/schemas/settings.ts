/** Zod schemas for /app/settings/* server actions and routes (EPIC-10). */
import { z } from "zod";

import { ehHexValido } from "@/lib/branding/rampa";
import { normalizarTags } from "@/lib/contacts/tag-normalizada";
import { IDIOMAS } from "@/lib/i18n/idiomas";
import { DIAS_MAXIMO_DO_RECORTE } from "@/lib/kanban/recorte-de-encerrados";
import { DIAS_MAXIMO_PARA_REABRIR } from "@/lib/leads/janela-do-perdido";
import {
  ICONES_DE_ATALHO,
  MAX_ATALHOS,
  MODOS_DE_DISCAGEM,
  modeloAceito,
  TAMANHO_MAXIMO_DO_MODELO,
  TAMANHO_MAXIMO_DO_ROTULO,
} from "@/lib/leads/atalhos-do-card";
import {
  MAX_CARACTERES_DA_CATEGORIA_DE_PERDA,
  MAX_CATEGORIAS_DE_PERDA,
} from "@/lib/schemas/leads";
import { MOEDAS_SERVIDAS } from "@/lib/money";

import { conversationTagSchema } from "./messaging";
import { mostrarQuandoSchema } from "./mostrar-quando";

const LOCALES = IDIOMAS;

/** G6-02: organizations.settings.ai_dispatch_mode (edge-contract do Vendaval). */
export const AI_DISPATCH_MODES = ["native", "external"] as const;
export type AiDispatchMode = (typeof AI_DISPATCH_MODES)[number];
export const aiDispatchModeSchema = z.enum(AI_DISPATCH_MODES).catch("native");

export const canonicalConversationTagsSchema = z
  .array(conversationTagSchema)
  .max(50)
  .transform((tags) => Array.from(new Set(tags)))
  .catch([]);
export type CanonicalConversationTags = z.infer<typeof canonicalConversationTagsSchema>;
export type Locale = (typeof LOCALES)[number];

export const SEM_PREFERENCIA_DE_IDIOMA = "auto";

export const profileSchema = z.object({
  full_name: z.string().min(1).max(120).nullable().optional(),
  locale: z.enum([...LOCALES, SEM_PREFERENCIA_DE_IDIOMA]),
  timezone: z.string().min(1).max(64),
  avatar_url: z
    .string()
    .url()
    .max(2048)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
});
export type ProfileInput = z.infer<typeof profileSchema>;

const CURRENCIES = MOEDAS_SERVIDAS;

export const tenantSchema = z.object({
  display_name: z.string().min(1).max(120),
  legal_name: z.string().min(1).max(200),
  cnpj: z
    .string()
    .max(20)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  timezone: z.string().min(1).max(64),
  locale: z.enum(LOCALES),
  currency: z.enum(CURRENCIES),
  media_retention_days: z.coerce.number().int().min(30).max(3650),
  media_retention_enforced: z.boolean(),
  dpo_email: z
    .string()
    .email()
    .max(200)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  privacy_policy_url: z
    .string()
    .url()
    .max(2048)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
});
export type TenantInput = z.infer<typeof tenantSchema>;

export const NOTIFICATION_CATEGORIES = [
  "lead_assigned",
  "lead_won",
  "lead_lost",
  "mention",
] as const;
export const NOTIFICATION_CHANNELS = ["email", "in_app", "push"] as const;

export const notificationPrefsSchema = z.object({
  prefs: z.array(
    z.object({
      category: z.enum(NOTIFICATION_CATEGORIES),
      channel: z.enum(NOTIFICATION_CHANNELS),
      enabled: z.boolean(),
    }),
  ),
});
export type NotificationPrefsInput = z.infer<typeof notificationPrefsSchema>;

export const chaveDeCampoDoFunilSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/i, "Use letters, numbers and underscore");

export const customFieldSchema = z.object({
  key: chaveDeCampoDoFunilSchema,
  label: z.string().min(1).max(80),
  type: z.enum([
    "text",
    "textarea",
    "number",
    "currency",
    "date",
    "select",
    "multiselect",
    "searchable_select",
    "boolean",
    "email",
    "phone",
    "url",
    "file",
  ]),
  required: z.boolean().optional(),
  escopo: z.enum(["negocio", "contato"]).optional(),
  obrigatorio_em: z
    .object({
      etapas: z.array(z.string().uuid()).max(50).optional(),
      ao_ganhar: z.boolean().optional(),
      ao_perder: z.boolean().optional(),
    })
    .optional(),
  options: z
    .array(
      z.object({
        value: z.string().min(1),
        label: z.string().min(1),
        aliases: z.array(z.string().min(1).max(80)).max(20).optional(),
      }),
    )
    .optional(),
  mostrar_quando: mostrarQuandoSchema.optional(),
  padrao: z.string().optional(),
  mensagem_padrao: z.string().optional(),
  allow_new: z.boolean().optional(),
  multiple: z.boolean().optional(),
  mostrar_no_resumo_da_passagem: z.boolean().optional(),
});
export type CustomFieldDef = z.infer<typeof customFieldSchema>;

export const MAX_CAMPOS_DO_NEGOCIO = 50;

export const MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO = `The pipeline accepts at most ${MAX_CAMPOS_DO_NEGOCIO} deal fields. Contact fields don't count toward this.`;

export const MENSAGEM_DE_CHAVE_REPETIDA = (keyLocal: string) =>
  `The key "${keyLocal}" appears more than once in this pipeline's fields. Each field needs its own key.`;

export const camposDoFunilPatchSchema = z
  .array(customFieldSchema)
  .superRefine((fieldsLocal, ctx) => {
    const ofDeal = fieldsLocal.filter((field) => field.escopo !== "contato").length;
    if (ofDeal > MAX_CAMPOS_DO_NEGOCIO) {
      ctx.addIssue({
        code: "custom",
        message: `${MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO} Received ${ofDeal}.`,
      });
    }
    const seenItems = new Set<string>();
    for (const fieldLocal of fieldsLocal) {
      if (seenItems.has(fieldLocal.key)) {
        ctx.addIssue({ code: "custom", message: MENSAGEM_DE_CHAVE_REPETIDA(fieldLocal.key) });
        return;
      }
      seenItems.add(fieldLocal.key);
    }
  });

export const CAMPOS_COPIAVEIS_NA_RETOMADA = [
  "custom_fields",
  "tags",
  "description",
  "value_cents",
  "currency",
  "expected_close_date",
  "owner_user_id",
  "owner_agent_id",
] as const;

export const pipelineConfigPatchSchema = z.object({
  vocabulary: z
    .object({
      lead: z.string().min(1).max(40).optional(),
      deal: z.string().min(1).max(40).optional(),
      won: z.string().min(1).max(40).optional(),
      lost: z.string().min(1).max(40).optional(),
    })
    .optional(),
  fields: camposDoFunilPatchSchema.optional(),
  lost_reasons: z
    .array(
      z.union([
        z.string().min(1).max(80),
        z.object({
          label: z.string().min(1).max(80),
          categoria: z.string().min(1).max(40).optional(),
        }),
      ]),
    )
    .max(50)
    .optional(),
  lost_reason_categories: z
    .array(z.string().min(1).max(MAX_CARACTERES_DA_CATEGORIA_DE_PERDA))
    .max(MAX_CATEGORIAS_DE_PERDA)
    .optional(),
  won_reasons: z.array(z.string().min(1).max(80)).max(50).optional(),
  won_reason_required: z.boolean().optional(),
  comanda_no_ganho: z.boolean().optional(),
  reabertura: z.enum(["mesmo_registro", "novo_negocio"]).optional(),
  reabertura_campos: z.array(z.enum(CAMPOS_COPIAVEIS_NA_RETOMADA)).max(8).optional(),
  entrada_do_inbox: z
    .object({
      ativa: z.boolean(),
      stage_id: z.uuid().nullable().optional(),
    })
    .optional(),
  ocultar_encerrados_dias: z.number().int().min(0).max(DIAS_MAXIMO_DO_RECORTE).optional(),
  reabrir_perdido_dias: z.number().int().min(0).max(DIAS_MAXIMO_PARA_REABRIR).optional(),
  atalhos: z
    .array(
      z.object({
        rotulo: z.string().trim().min(1).max(TAMANHO_MAXIMO_DO_ROTULO),
        icone: z.enum(ICONES_DE_ATALHO),
        url: z
          .string()
          .trim()
          .min(1)
          .max(TAMANHO_MAXIMO_DO_MODELO)
          .refine(modeloAceito, { message: "esquema_nao_permitido" }),
        discagem: z.enum(MODOS_DE_DISCAGEM).optional(),
      }),
    )
    .max(MAX_ATALHOS)
    .optional(),
});
export type PipelineConfigPatch = z.infer<typeof pipelineConfigPatchSchema>;

export const platformBrandingSchema = z.object({
  app_name: z.string().trim().min(1).max(120).nullable(),
  logo_url: z.string().trim().url().max(2048).nullable(),
  accent_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  accent_dark_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  show_powered_by: z.boolean(),
});
export type PlatformBrandingInput = z.infer<typeof platformBrandingSchema>;

export const marcaDaOrganizacaoSchema = z.object({
  app_name: z.string().trim().min(1).max(120).nullable(),
  accent_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  accent_dark_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  email_from_name: z.string().trim().max(120).nullable(),
  email_reply_to: z
    .string()
    .trim()
    .max(254)
    .refine((valueLocal) => valueLocal === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valueLocal), {
      message: "Use an email address like contact@yourcompany.com",
    })
    .nullable(),
});
export type MarcaDaOrganizacaoInput = z.infer<typeof marcaDaOrganizacaoSchema>;

export const contaResendDaOrganizacaoSchema = z.object({
  api_key: z.string().trim().min(10, "Paste the key from your Resend account.").max(200),
  from_email: z
    .string()
    .trim()
    .max(254)
    .refine((valueLocal2) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(valueLocal2), {
      message: "Use an email address like contact@yourcompany.com",
    }),
});
export type ContaResendDaOrganizacaoInput = z.infer<typeof contaResendDaOrganizacaoSchema>;

export const agendaSettingsWriteSchema = z.strictObject({
  confirmation_delay_minutes: z.number().int().min(1).max(10080),
  unknown_protection_minutes: z.number().int().min(1).max(10080),
  pending_expires_after_minutes: z.number().int().min(15).max(10080).default(1440),
}).refine(v => v.unknown_protection_minutes >= v.confirmation_delay_minutes, {message:"The protection deadline must be longer than the confirmation deadline."});
export const agendaSettingsSchema = agendaSettingsWriteSchema.catch({confirmation_delay_minutes:10,unknown_protection_minutes:1440,pending_expires_after_minutes:1440});

export const internalContactTagsSchema = z.array(z.string()).catch([]);

export const teamContactTagsSchema = z.array(z.string()).catch([]);

export const crmSettingsSchema = z
  .object({
    cliente_pela_agenda: z.boolean().catch(false),
    internal_contact_tags: internalContactTagsSchema,
    team_contact_tags: teamContactTagsSchema,
    telefone_de_ficha_vazia: z.boolean().catch(false),
    nome_informado_no_atendimento: z.boolean().catch(false),
    avisar_transferencia_no_whatsapp: z.boolean().catch(true),
    cliente_pela_venda: z.boolean().catch(false),
    pos_venda_dias: z.number().int().min(0).max(365).catch(0),
    duplicados_por_nome: z.boolean().catch(false),
  })
  .catch({
    cliente_pela_agenda: false,
    internal_contact_tags: [],
    team_contact_tags: [],
    telefone_de_ficha_vazia: false,
    nome_informado_no_atendimento: false,
    avisar_transferencia_no_whatsapp: true,
    cliente_pela_venda: false,
    pos_venda_dias: 0,
    duplicados_por_nome: false,
  });

export const CONTEUDOS_NA_TELA_BLOQUEADA = ["oculto", "nome", "nome_e_previa"] as const;
export type ConteudoNaTelaBloqueada = (typeof CONTEUDOS_NA_TELA_BLOQUEADA)[number];
export const CONTEUDO_NA_TELA_BLOQUEADA_PADRAO: ConteudoNaTelaBloqueada = "nome";

export const conteudoNaTelaBloqueadaWriteSchema = z.enum(CONTEUDOS_NA_TELA_BLOQUEADA);

export const notificacoesSettingsSchema = z
  .object({
    conteudo_na_tela_bloqueada: conteudoNaTelaBloqueadaWriteSchema.catch(CONTEUDO_NA_TELA_BLOQUEADA_PADRAO),
  })
  .catch({ conteudo_na_tela_bloqueada: CONTEUDO_NA_TELA_BLOQUEADA_PADRAO });

export function conteudoNaTelaBloqueada(settings: unknown): ConteudoNaTelaBloqueada {
  const notifications =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).notificacoes
      : undefined;
  return notificacoesSettingsSchema.parse(notifications ?? {}).conteudo_na_tela_bloqueada;
}

export function clientePelaAgendaLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).cliente_pela_agenda === true;
}

export function tagsInternasDaOrg(settings: unknown): string[] {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return normalizarTags(crmSettingsSchema.parse(crm ?? {}).internal_contact_tags);
}

export function tagsDaEquipeDaOrg(settings: unknown): string[] {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return normalizarTags(crmSettingsSchema.parse(crm ?? {}).team_contact_tags);
}

export function telefoneDeFichaVaziaLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).telefone_de_ficha_vazia === true;
}

export interface RegrasDeCliente {
  pelaAgenda: boolean;
  pelaVenda: boolean;
  posVendaDias: number;
}

export function regrasDeCliente(settings: unknown): RegrasDeCliente {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  const read = crmSettingsSchema.parse(crm ?? {});
  return {
    pelaAgenda: read.cliente_pela_agenda === true,
    pelaVenda: read.cliente_pela_venda === true,
    posVendaDias: read.pos_venda_dias,
  };
}

export function clientePelaVendaLigado(settings: unknown): boolean {
  return regrasDeCliente(settings).pelaVenda;
}

export function duplicadosPorNomeLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).duplicados_por_nome === true;
}

export function colegasPodemMexerNaAgendaLigado(settings: unknown): boolean {
  const root =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return root?.colegas_podem_mexer_na_agenda !== false;
}

export const AVISO_MEET_ABERTO =
  "⚠ With an open Meet, whoever has the meeting link gets in alone, with nobody admitting them. The link is the door: do not publish it where it circulates freely.";

export function meetAbertoLigado(settings: unknown): boolean {
  const rootLocal =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return rootLocal?.google_meet_acesso_aberto === true;
}

export function nomeInformadoLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).nome_informado_no_atendimento === true;
}

export function avisoDeTransferenciaLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).avisar_transferencia_no_whatsapp;
}

export const LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA = 1_500;
export const LIMITE_MINIMO_DO_PESO_DA_MEMORIA = 100;
export const LIMITE_MAXIMO_DO_PESO_DA_MEMORIA = 50_000;

export const limiteDoPesoDaMemoriaWriteSchema = z
  .number()
  .int()
  .min(LIMITE_MINIMO_DO_PESO_DA_MEMORIA)
  .max(LIMITE_MAXIMO_DO_PESO_DA_MEMORIA);

export function limiteDoPesoDaMemoria(settings: unknown): number {
  const rootLocal2 =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const block = rootLocal2?.memoria_da_ia;
  const valueLocal3 =
    block && typeof block === "object" && !Array.isArray(block)
      ? (block as Record<string, unknown>).limite_do_aviso_tokens
      : undefined;
  return limiteDoPesoDaMemoriaWriteSchema.catch(LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA).parse(valueLocal3);
}

export const OUVIDORIA_CHAVE = "ouvidoria";

export const ouvidoriaSchema = z
  .object({
    ativa: z.boolean().catch(false),
  })
  .catch({ ativa: false });

export type OuvidoriaDaOrganizacao = z.infer<typeof ouvidoriaSchema>;

export function ouvidoriaDeclarada(settings: unknown): OuvidoriaDaOrganizacao {
  const rootLocal3 =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return ouvidoriaSchema.parse(rootLocal3?.[OUVIDORIA_CHAVE] ?? {});
}

export function ouvidoriaLigada(settings: unknown): boolean {
  return ouvidoriaDeclarada(settings).ativa === true;
}

export function recorrenciaNoGanhoLigada(settings: unknown): boolean {
  const rootLocal4 =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const finance = rootLocal4?.financeiro;
  return (
    !!finance &&
    typeof finance === "object" &&
    (finance as Record<string, unknown>).recorrencia_no_ganho === true
  );
}

export const ENTRADA_AUTOMATICA_NO_FUNIL_CHAVE = "entrada_automatica_no_funil";

export const entradaAutomaticaNoFunilSchema = z
  .object({ ativa: z.boolean().catch(false) })
  .catch({ ativa: false });

export type EntradaAutomaticaNoFunil = z.infer<typeof entradaAutomaticaNoFunilSchema>;

export function entradaAutomaticaNoFunilDeclarada(settings: unknown): EntradaAutomaticaNoFunil {
  const rootLocal5 =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return entradaAutomaticaNoFunilSchema.parse(rootLocal5?.[ENTRADA_AUTOMATICA_NO_FUNIL_CHAVE] ?? {});
}
