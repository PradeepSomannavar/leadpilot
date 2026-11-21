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

/** Os idiomas que a interface REALMENTE serve. */
const LOCALES = IDIOMAS;

/** G6-02: organizations.settings.ai_dispatch_mode (edge-contract do Vendaval). */
export const AI_DISPATCH_MODES = ["native", "external"] as const;
export type AiDispatchMode = (typeof AI_DISPATCH_MODES)[number];
export const aiDispatchModeSchema = z.enum(AI_DISPATCH_MODES).catch("native");

/**
 * G3-05: vocabulário canônico de tags de conversa, persistido em
 * organizations.settings.canonical_conversation_tags (spec 13 §3.3 — org-scoped …
 */
export const canonicalConversationTagsSchema = z
  .array(conversationTagSchema)
  .max(50)
  .transform((tags) => Array.from(new Set(tags)))
  .catch([]);
export type CanonicalConversationTags = z.infer<typeof canonicalConversationTagsSchema>;
export type Locale = (typeof LOCALES)[number];

/** "Sigo minha empresa" — a ausência de preferência, com um valor para ela. */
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

/**
 * As moedas servidas vêm de `lib/money`, pelo mesmo motivo que os idiomas vêm
 * de `lib/i18n/idiomas`:
 */
const MOEDAS = MOEDAS_SERVIDAS;

export const tenantSchema = z.object({
  display_name: z.string().min(1).max(120),
  legal_name: z.string().min(1).max(200),
  cnpj: z
    .string()
    .max(20)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  /**
   * O país da organização (issue #1033): ISO-3166 alpha-2, maiúsculas, `null` =
   * Brasil.
   */
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  timezone: z.string().min(1).max(64),
  locale: z.enum(LOCALES),
  currency: z.enum(MOEDAS),
  media_retention_days: z.coerce.number().int().min(30).max(3650),
  /**
   * Interruptor da limpeza automática de mídia antiga (issue #1534, migration
   * 0557).
   */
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

/**
 * A CHAVE de um campo personalizado do funil — a mesma régua da ESCRITA
 * (`customFieldSchema.key`) e a mesma que qualquer leitura por chave precisa.
 */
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
  /**
   * A QUE PERTENCE O CAMPO (issue #2791): ao NEGÓCIO (`negocio`) ou ao CONTATO
   * (`contato`).
   */
  escopo: z.enum(["negocio", "contato"]).optional(),
  /** QUANDO este campo passa a OBRIGAR (issue #1536). */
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
        /**
         * APELIDOS da opção (issue #2521): outras grafias que devem casar com
         * ela. `Nova York` ← `New York`, `NY`, `NYC`.
         */
        aliases: z.array(z.string().min(1).max(80)).max(20).optional(),
      }),
    )
    .optional(),
  /**
   * QUANDO este campo aparece (issue #2728) — "mostrar só quando outro tem
   * determinado valor".
   */
  mostrar_quando: mostrarQuandoSchema.optional(),
  /**
   * O FORMATO que o valor tem de ter (issue #2730): regex em string, na grafia
   * do `pipeline.settings.fields` — `"^\\d{1,2}(,\\d{1,2})*$"` por exemplo.
   */
  padrao: z.string().optional(),
  mensagem_padrao: z.string().optional(),
  /** PERMITIR VALOR NOVO (issue #2521) — só faz sentido no `searchable_select`. */
  allow_new: z.boolean().optional(),
  /** MÚLTIPLA ESCOLHA (issue #3182) — só faz sentido no `searchable_select`. */
  multiple: z.boolean().optional(),
  /** MOSTRAR NO RESUMO DA PASSAGEM (issue #4303). */
  mostrar_no_resumo_da_passagem: z.boolean().optional(),
});
export type CustomFieldDef = z.infer<typeof customFieldSchema>;

/** A COTA DE CAMPOS DO NEGÓCIO por funil (issue #3111). */
export const MAX_CAMPOS_DO_NEGOCIO = 50;

/** A recusa do teto, legível: diz o número e o que não entra na conta. */
export const MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO = `The pipeline accepts at most ${MAX_CAMPOS_DO_NEGOCIO} deal fields. Contact fields don't count toward this.`;

/** A recusa da chave repetida (#4043), legível — e com a chave dentro. */
export const MENSAGEM_DE_CHAVE_REPETIDA = (chave: string) =>
  `The key "${chave}" appears more than once in this pipeline's fields. Each field needs its own key.`;

/** `fields` do PATCH: a cota conta só os campos do NEGÓCIO. */
export const camposDoFunilPatchSchema = z
  .array(customFieldSchema)
  .superRefine((campos, ctx) => {
    const doNegocio = campos.filter((campo) => campo.escopo !== "contato").length;
    if (doNegocio > MAX_CAMPOS_DO_NEGOCIO) {
      ctx.addIssue({
        code: "custom",
        message: `${MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO} Received ${doNegocio}.`,
      });
    }
    // Uma issue só: cinco repetições da mesma chave não são cinco consertos.
    const vistas = new Set<string>();
    for (const campo of campos) {
      if (vistas.has(campo.key)) {
        ctx.addIssue({ code: "custom", message: MENSAGEM_DE_CHAVE_REPETIDA(campo.key) });
        return;
      }
      vistas.add(campo.key);
    }
  });

/** Os campos que a retomada de negócio encerrado pode copiar (issue #1538). */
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
  /**
   * Os motivos de perda do funil (issue #1537): texto puro continua valendo —
   * nenhum funil existente precisa migrar dado — e quem quiser agrupar no …
   */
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
  /** AS CATEGORIAS DE PERDA DESTE FUNIL (#4437). */
  lost_reason_categories: z
    .array(z.string().min(1).max(MAX_CARACTERES_DA_CATEGORIA_DE_PERDA))
    .max(MAX_CATEGORIAS_DE_PERDA)
    .optional(),
  /**
   * O MOTIVO DE GANHO por funil (issue #1536) — espelho de `lost_reasons`.
   * Sem lista cadastrada o motivo é texto livre;
   */
  won_reasons: z.array(z.string().min(1).max(80)).max(50).optional(),
  /** Obrigatóriedade do motivo de ganho, opt-in por funil (padrão: não exigir). */
  won_reason_required: z.boolean().optional(),
  /** A comanda do ganho, opt-in por funil (CR do PR #2220, #1477). */
  comanda_no_ganho: z.boolean().optional(),
  /**
   * O que acontece quando um negócio ENCERRADO volta (issue #1538). Ausente é
   * `mesmo_registro`, o comportamento de antes: reabre o mesmo negócio.
   */
  reabertura: z.enum(["mesmo_registro", "novo_negocio"]).optional(),
  /** O que a retomada copia da origem; ausente é o piso (`custom_fields` e tags). */
  reabertura_campos: z.array(z.enum(CAMPOS_COPIAVEIS_NA_RETOMADA)).max(8).optional(),
  /**
   * A ENTRADA DO INBOX — em que ETAPA deste funil a conversa nova vira card
   * (issue #3011, fatia 1).
   */
  entrada_do_inbox: z
    .object({
      ativa: z.boolean(),
      stage_id: z.uuid().nullable().optional(),
    })
    .optional(),
  /**
   * O RECORTE DE ENCERRADOS ANTIGOS do quadro (#2995) — a opção POR FUNIL que
   * deixa fora da tela os negócios encerrados há mais de N dias.
   */
  ocultar_encerrados_dias: z.number().int().min(0).max(DIAS_MAXIMO_DO_RECORTE).optional(),
  /**
   * A JANELA DO NEGÓCIO PERDIDO QUE VOLTA (#4076): quantos dias depois da
   * perda a mensagem do contato ainda REABRE o mesmo card em vez de abrir um …
   */
  reabrir_perdido_dias: z.number().int().min(0).max(DIAS_MAXIMO_PARA_REABRIR).optional(),
  /**
   * OS ATALHOS DO CARD (issue #3487) — os botões que abrem outro sistema com o
   * dado do cliente:
   */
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
        /** A forma do telefone no `tel:` (2ª fatia da #3487). Opcional: */
        discagem: z.enum(MODOS_DE_DISCAGEM).optional(),
      }),
    )
    .max(MAX_ATALHOS)
    .optional(),
});
export type PipelineConfigPatch = z.infer<typeof pipelineConfigPatchSchema>;

/** A marca da INSTALAÇÃO (`platform_branding`) — o que a server action aceita. */
export const platformBrandingSchema = z.object({
  app_name: z.string().trim().min(1).max(120).nullable(),
  logo_url: z.string().trim().url().max(2048).nullable(),
  accent_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  /**
   * A cor da marca NO TEMA ESCURO (#2482) — o par de `accent_hex`, do mesmo
   * jeito que a tela já tem o par de logo.
   */
  accent_dark_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  show_powered_by: z.boolean(),
});
export type PlatformBrandingInput = z.infer<typeof platformBrandingSchema>;

/**
 * A marca da ORGANIZAÇÃO (`organizations.settings.branding`) — o cliente final
 * do revendedor, e o que a Server Action `updateMarcaDaOrganizacao` aceita.
 */
export const marcaDaOrganizacaoSchema = z.object({
  app_name: z.string().trim().min(1).max(120).nullable(),
  accent_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  /** A cor do TEMA ESCURO (#2482) — o par de `accent_hex`, mesma validação. */
  accent_dark_hex: z
    .string()
    .trim()
    .refine(ehHexValido, { message: "Use a color in the #rrggbb format" })
    .nullable(),
  /**
   * O remetente do e-mail de AUTOMAÇÃO da organização (#3287, fatia 1) — o nome
   * de exibição e o "responder para".
   */
  email_from_name: z.string().trim().max(120).nullable(),
  /**
   * `email_reply_to` valida com o MESMO piso de "cara de endereço" do disparo
   * (`lib/email/remetente-da-organizacao.ts`):
   */
  email_reply_to: z
    .string()
    .trim()
    .max(254)
    .refine((valor) => valor === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor), {
      message: "Use an email address like contact@yourcompany.com",
    })
    .nullable(),
});
export type MarcaDaOrganizacaoInput = z.infer<typeof marcaDaOrganizacaoSchema>;

/**
 * A CONTA Resend da organização (#3287, fatia da conta própria) — o que a
 * server action `conectarContaResendDaOrganizacao` aceita.
 */
export const contaResendDaOrganizacaoSchema = z.object({
  api_key: z.string().trim().min(10, "Paste the key from your Resend account.").max(200),
  from_email: z
    .string()
    .trim()
    .max(254)
    .refine((valor) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(valor), {
      message: "Use an email address like contact@yourcompany.com",
    }),
});
export type ContaResendDaOrganizacaoInput = z.infer<typeof contaResendDaOrganizacaoSchema>;

/** Prazos por organização. Leitura legada degrada; escrita usa schema estrito. */
export const agendaSettingsWriteSchema = z.strictObject({
  confirmation_delay_minutes: z.number().int().min(1).max(10080),
  unknown_protection_minutes: z.number().int().min(1).max(10080),
  /** Quanto tempo um pedido não confirmado segura o horário. */
  pending_expires_after_minutes: z.number().int().min(15).max(10080).default(1440),
}).refine(v => v.unknown_protection_minutes >= v.confirmation_delay_minutes, {message:"The protection deadline must be longer than the confirmation deadline."});
export const agendaSettingsSchema = agendaSettingsWriteSchema.catch({confirmation_delay_minutes:10,unknown_protection_minutes:1440,pending_expires_after_minutes:1440});

/** `organizations.settings.crm` — regras de CRM que cada organização liga para si. */
export const internalContactTagsSchema = z.array(z.string()).catch([]);

/**
 * `team_contact_tags` (#3534): a lista de etiquetas que marcam um contato da
 * EQUIPE QUE CONTINUA SENDO ATENDIDA — sócio que testa o agente, pessoa que …
 */
export const teamContactTagsSchema = z.array(z.string()).catch([]);

export const crmSettingsSchema = z
  .object({
    cliente_pela_agenda: z.boolean().catch(false),
    internal_contact_tags: internalContactTagsSchema,
    team_contact_tags: teamContactTagsSchema,
    /**
     * `telefone_de_ficha_vazia` (issue #2593): o telefone que o cliente diz
     * numa conversa entra SOZINHO na ficha SEM número — sem passar pela fila de …
     */
    telefone_de_ficha_vazia: z.boolean().catch(false),
    nome_informado_no_atendimento: z.boolean().catch(false),
    /**
     * `avisar_transferencia_no_whatsapp` (#3784): a transferência para atendimento
     * humano também manda o aviso ao número do Aviso no WhatsApp.
     */
    avisar_transferencia_no_whatsapp: z.boolean().catch(true),
    /**
     * `cliente_pela_venda` (#3644): quem JÁ COMPROU (tem negócio `won` e nenhum
     * aberto) volta pelo funil de clientes, e não pelo de captação.
     */
    cliente_pela_venda: z.boolean().catch(false),
    /**
     * `pos_venda_dias` (#3644): a janela em que a conversa de quem acabou de
     * comprar NÃO abre negócio nenhum. `0` (o padrão) desliga a janela:
     */
    pos_venda_dias: z.number().int().min(0).max(365).catch(0),
    /**
     * `duplicados_por_nome` (#4138): a tela Contatos › Duplicados também sugere
     * pares pelo NOME, na seção "Parecidos — confira".
     */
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

/**
 * `organizations.settings.notificacoes.conteudo_na_tela_bloqueada` — o que o
 * aviso do celular mostra com a tela bloqueada:
 */
export const CONTEUDOS_NA_TELA_BLOQUEADA = ["oculto", "nome", "nome_e_previa"] as const;
export type ConteudoNaTelaBloqueada = (typeof CONTEUDOS_NA_TELA_BLOQUEADA)[number];
export const CONTEUDO_NA_TELA_BLOQUEADA_PADRAO: ConteudoNaTelaBloqueada = "nome";

export const conteudoNaTelaBloqueadaWriteSchema = z.enum(CONTEUDOS_NA_TELA_BLOQUEADA);

export const notificacoesSettingsSchema = z
  .object({
    conteudo_na_tela_bloqueada: conteudoNaTelaBloqueadaWriteSchema.catch(CONTEUDO_NA_TELA_BLOQUEADA_PADRAO),
  })
  .catch({ conteudo_na_tela_bloqueada: CONTEUDO_NA_TELA_BLOQUEADA_PADRAO });

/** O que aparece com a tela bloqueada nesta organização. Nunca lança. */
export function conteudoNaTelaBloqueada(settings: unknown): ConteudoNaTelaBloqueada {
  const notificacoes =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).notificacoes
      : undefined;
  return notificacoesSettingsSchema.parse(notificacoes ?? {}).conteudo_na_tela_bloqueada;
}

/** A regra "cliente pela agenda" está ligada nesta organização? Nunca lança. */
export function clientePelaAgendaLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).cliente_pela_agenda === true;
}

/**
 * As etiquetas de contato INTERNO desta organização, na forma em que o banco as
 * guarda (`normalizarTag`: minúscula, aparada, sem repetição).
 */
export function tagsInternasDaOrg(settings: unknown): string[] {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return normalizarTags(crmSettingsSchema.parse(crm ?? {}).internal_contact_tags);
}

/**
 * Lê `organizations.settings.crm.team_contact_tags` (#3534) já normalizada —
 * minúscula, aparada, sem repetição —, a MESMA forma que `tagsInternasDaOrg`.
 */
export function tagsDaEquipeDaOrg(settings: unknown): string[] {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return normalizarTags(crmSettingsSchema.parse(crm ?? {}).team_contact_tags);
}

/**
 * O interruptor de #2593 está ligado nesta organização? **Desligado por
 * padrão**, e nunca lança.
 */
export function telefoneDeFichaVaziaLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).telefone_de_ficha_vazia === true;
}

/** As regras de CONTATO do bloco `settings.crm`, lidas de UMA vez (#3644). */
export interface RegrasDeCliente {
  /** `first_service_at` preenchido passa a contar como cliente (migration 0262). */
  pelaAgenda: boolean;
  /** Negócio ganho sem nada aberto conta como cliente (#3644). */
  pelaVenda: boolean;
  /** Janela, em dias, em que a conversa de quem acabou de comprar não abre card. */
  posVendaDias: number;
}

export function regrasDeCliente(settings: unknown): RegrasDeCliente {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  const lido = crmSettingsSchema.parse(crm ?? {});
  return {
    pelaAgenda: lido.cliente_pela_agenda === true,
    pelaVenda: lido.cliente_pela_venda === true,
    posVendaDias: lido.pos_venda_dias,
  };
}

/** A regra "cliente pela venda" está ligada nesta organização? Nunca lança. */
export function clientePelaVendaLigado(settings: unknown): boolean {
  return regrasDeCliente(settings).pelaVenda;
}

/**
 * A SUGESTÃO DE DUPLICADO PELO NOME está ligada nesta organização? **Desligada
 * por padrão**, e nunca lança (#4138).
 */
export function duplicadosPorNomeLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).duplicados_por_nome === true;
}

/**
 * A OPÇÃO "ATENDENTES PODEM MEXER NA AGENDA DOS COLEGAS" (migration 0343,
 * issue #978) — a agenda como opção POR ORGANIZAÇÃO, LIGADA POR PADRÃO.
 */
export function colegasPodemMexerNaAgendaLigado(settings: unknown): boolean {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return raiz?.colegas_podem_mexer_na_agenda !== false;
}

/**
 * A opção "MEET ABERTO" (#2063) — reunião criada pelo CRM com o link que
 * qualquer um com o link entra, sem "pedir para participar".
 */
/** O AVISO DE RISCO da opção — a frase que a tela mostra ao lado do interruptor. */
export const AVISO_MEET_ABERTO =
  "⚠ With an open Meet, whoever has the meeting link gets in alone, with nobody admitting them. The link is the door: do not publish it where it circulates freely.";

export function meetAbertoLigado(settings: unknown): boolean {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return raiz?.google_meet_acesso_aberto === true;
}

/** Só true booleano autoriza preencher o nome vazio a partir do texto real do atendimento. */
export function nomeInformadoLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).nome_informado_no_atendimento === true;
}

/** Ausente liga; só o booleano `false` tira as transferências do Aviso no WhatsApp. */
export function avisoDeTransferenciaLigado(settings: unknown): boolean {
  const crm =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).crm
      : undefined;
  return crmSettingsSchema.parse(crm ?? {}).avisar_transferencia_no_whatsapp;
}

/**
 * `organizations.settings.memoria_da_ia.limite_do_aviso_tokens` — acima deste
 * peso a tela Memória da IA AVISA que a memória pesa. Só avisa:
 */
export const LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA = 1_500;
/** Abaixo disto uma regra de duas frases já acende o aviso, e ele vira ruído. */
export const LIMITE_MINIMO_DO_PESO_DA_MEMORIA = 100;
/**
 * O documento aceita até 50 mil caracteres (≈14 mil tokens, `postSchema` de
 * `app/api/v1/ai/memory/route.ts`);
 */
export const LIMITE_MAXIMO_DO_PESO_DA_MEMORIA = 50_000;

export const limiteDoPesoDaMemoriaWriteSchema = z
  .number()
  .int()
  .min(LIMITE_MINIMO_DO_PESO_DA_MEMORIA)
  .max(LIMITE_MAXIMO_DO_PESO_DA_MEMORIA);

/** O limite do aviso de peso da memória nesta organização. Nunca lança. */
export function limiteDoPesoDaMemoria(settings: unknown): number {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const bloco = raiz?.memoria_da_ia;
  const valor =
    bloco && typeof bloco === "object" && !Array.isArray(bloco)
      ? (bloco as Record<string, unknown>).limite_do_aviso_tokens
      : undefined;
  return limiteDoPesoDaMemoriaWriteSchema.catch(LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA).parse(valor);
}

/** O MÓDULO DE OUVIDORIA (#3611, fatia 1) — `settings.ouvidoria`. */
export const OUVIDORIA_CHAVE = "ouvidoria";

export const ouvidoriaSchema = z
  .object({
    /** A porta de ENTRADA do módulo. Ausente/`false`/lixo = desligado. */
    ativa: z.boolean().catch(false),
  })
  .catch({ ativa: false });

export type OuvidoriaDaOrganizacao = z.infer<typeof ouvidoriaSchema>;

/** O bloco lido de `organizations.settings`. Nunca lança. */
export function ouvidoriaDeclarada(settings: unknown): OuvidoriaDaOrganizacao {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return ouvidoriaSchema.parse(raiz?.[OUVIDORIA_CHAVE] ?? {});
}

/** Atalho booleano para quem só precisa saber se o módulo aceita registro. */
export function ouvidoriaLigada(settings: unknown): boolean {
  return ouvidoriaDeclarada(settings).ativa === true;
}

/**
 * A RECORRÊNCIA DO NEGÓCIO GANHO (#3602, doc 312 = A) —
 * `settings.financeiro.recorrencia_no_ganho`.
 */
export function recorrenciaNoGanhoLigada(settings: unknown): boolean {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const financeiro = raiz?.financeiro;
  return (
    !!financeiro &&
    typeof financeiro === "object" &&
    (financeiro as Record<string, unknown>).recorrencia_no_ganho === true
  );
}

/** A ENTRADA AUTOMÁTICA NO FUNIL (#3603, fatia 1) — `settings.entrada_automatica_no_funil`. */
export const ENTRADA_AUTOMATICA_NO_FUNIL_CHAVE = "entrada_automatica_no_funil";

export const entradaAutomaticaNoFunilSchema = z
  .object({ ativa: z.boolean().catch(false) })
  .catch({ ativa: false });

export type EntradaAutomaticaNoFunil = z.infer<typeof entradaAutomaticaNoFunilSchema>;

/** O bloco lido de `organizations.settings`. Nunca lança. */
export function entradaAutomaticaNoFunilDeclarada(settings: unknown): EntradaAutomaticaNoFunil {
  const raiz =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  return entradaAutomaticaNoFunilSchema.parse(raiz?.[ENTRADA_AUTOMATICA_NO_FUNIL_CHAVE] ?? {});
}
