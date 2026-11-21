// `OutboundMedia` é reusado, não redefinido: um segundo tipo com os mesmos 4
// campos diverge em silêncio na primeira vez que um lado ganhar um campo.
import type { SendMessageInput } from "@/lib/schemas";
import type { FetchedMedia } from "@/lib/messaging/media/types";
import type { OutboundMedia } from "@/lib/waha/media-send";
import type { TemplateContract } from "@/lib/channels/meta/template-contract";
import type { ContatoDoAparelho } from "@/lib/waha/client";
import type { DefeitoDoNumero } from "./defeito-do-numero";

// O tipo do contato do aparelho ATRAVESSA o seam como tipo só (o import some na
// compilação), do mesmo jeito do `OutboundMedia` acima:
export type { OutboundMedia, ContatoDoAparelho };

export type ChannelProvider =
  | "waha"
  | "meta_cloud"
  | "zernio"
  | "zernio_social"
  | "wacalls"
  | "datafy"
  /**
   * Bot do Telegram, o do @BotFather (#3440). Entra com o TIPO, e não como uma
   * variação de um dos canais de WhatsApp, porque o endereço dele não é
   * telefone: é o `chat_id` que o próprio bot recebe no update. Ver
   * `./adapters/telegram.ts` e a ausência dele em `PROVIDERS_DE_TELEFONE`.
   */
  | "telegram";

/**
 * Os providers que transportam MENSAGEM — o subconjunto sobre o qual a matriz
 * de capabilities, os adapters e as fontes de template fazem sentido.
 */
export type ProviderDeMensagem = Exclude<ChannelProvider, "wacalls">;

export interface ChannelCapabilities {
  /** Pode enviar texto livre a qualquer momento? false = exige template fora da janela. */
  freeformOutsideWindow: boolean;
  /** A plataforma hospeda definições de mensagem que precisam de aprovação prévia. */
  requiresTemplates: boolean;
  /**
   * O canal permite CRIAR e EDITAR essas definições pela API — ou só lê as que
   * já existem?
   */
  canManageTemplates: boolean;
  /** Há risco de banimento por volume/padrão → arma throttle, warm-up e cap. */
  banRisk: boolean;
  /** Intervalo mínimo imposto PELA PLATAFORMA entre msgs ao mesmo destinatário (ms). */
  minIntervalMs: number | null;
  /** O que o canal faz com a NOTA DE VOZ que sai daqui: */
  voiceNote: "server-convert" | "opus-only" | "none";
  groups: "full" | "limited" | "none";
  /** Mensagem entregue gera custo → decisões de envio precisam considerar orçamento. */
  costPerMessage: boolean;
  /** O atendente pode editar e apagar para todos uma mensagem já enviada. */
  alteraMensagemEnviada: boolean;
  /** O adapter deste canal aceita reagir a mensagens. */
  podeReagir: boolean;
  /**
   * O PROVEDOR faz a transmissão: recebe a lista inteira e um modelo, e manda a
   * todos de uma vez, com o relatório por destinatário (migration 0712).
   */
  transmissao: boolean;
  /**
   * O canal deixa LER, em bloco e paginado, a AGENDA DE CONTATOS do aparelho
   * pareado — o que o número da empresa salvou no celular?
   */
  phonebook: boolean;
  /** O canal publica STATUS (o recado de imagem que some em 24 horas)? */
  statusUpdates: boolean;
  /** O canal devolve a VENDA à plataforma de anúncios (Meta) pela conversa? */
  reportaConversao: boolean;
}

/**
 * O vocabulário de tipo de mensagem de saída tem UMA fonte: o schema de entrada
 * da API.
 */
export type OutboundKind = SendMessageInput["type"];

/** O que o CRM sabe sobre o destinatário. Quem traduz para o endereço do canal é o adapter. */
export interface RecipientInput {
  isGroup: boolean;
  groupChatId: string | null;
  phoneNumber: string | null | undefined;
  /** `contacts.wa_identity` (migration 0027): 'phone:+E164' | 'lid:<digits>' | null. */
  waIdentity: string | null | undefined;
  /**
   * `contacts.wa_lid` (0122). Separado de `waIdentity` porque esta é GERADA com
   * o telefone na frente:
   */
  waLid?: string | null | undefined;
  /**
   * Endereço (chat) da última mensagem RECEBIDA na conversa, só quando a ficha
   * tem telefone extra.
   */
  ultimoRecebidoChatId?: string | null;
}

/** Contato compartilhado (vcard) — só `kind: "contact"`. */
export interface OutboundContact {
  fullName: string;
  phoneNumber: string;
  whatsappId: string;
  vcard: string;
}

/** Um grupo em que o número está. Só canais com capacidade `groups` diferente de "none". */
export interface ChannelGroup {
  chatId: string;
  subject: string | null;
}

/** A organização em nome de quem a operação de canal acontece. */
export interface ChannelTenantScope {
  organizationId: string;
}

export interface OutboundEnvelope extends ChannelTenantScope {
  /** Callback interno: revalida a origem depois do preparo assíncrono e antes do transporte. */
  beforeSend?: () => Promise<void>;
  /** Identificador da sessão/número no provider (WAHA: nome da sessão). */
  sessionRef: string;
  /** Endereço já resolvido por `resolveRecipient`. */
  to: string;
  kind: OutboundKind;
  body?: string;
  media?: OutboundMedia;
  /** Cartão de contato — preenchido quando `kind === "contact"`. */
  contact?: OutboundContact;
  /**
   * Id que o PROVIDER dá a esta thread, quando ele endereça por thread própria
   * em vez de por telefone (`conversations.provider_conversation_id`).
   */
  providerConversationId?: string | null;
  /** A mensagem que ESTA responde, pelo id que o PROVIDER conhece. */
  replyToExternalId?: string | null;
}

/** Quem vê a publicação de Status — e a omissão é o desenho. */
export type PublicoDoStatus =
  | { tipo: "contatos"; /** Só dígitos, E.164 sem `+` (oito a quinze). */ numeros: string[] }
  | { tipo: "todos" };

/** O que a publicação de Status leva — ver `ChannelAdapter.publishStatus`. */
export interface PublishStatusInput extends ChannelTenantScope {
  /** Identificador da sessão/número no provider (WAHA: nome da sessão). */
  sessionRef: string;
  imagem: {
    mime: "image/jpeg" | "image/png";
    /** Base64 sem o prefixo `data:`. */
    base64: string;
  };
  /** Legenda curta que acompanha a imagem. */
  legenda?: string;
  publico: PublicoDoStatus;
}

/**
 * Uma conversão no vocabulário neutro que o canal traduz — ver
 * `ChannelAdapter.reportConversion`.
 */
export interface ChannelConversionInput extends ChannelTenantScope {
  sessionRef: string;
  /** Id da conversa NO provedor — o vínculo mais forte com o clique do anúncio. */
  providerConversationId: string | null;
  /** Só dígitos (E.164 sem `+`). Reforço de casamento, nunca o único. */
  phone: string | null;
  event: "Purchase" | "InitiateCheckout" | "LeadSubmitted" | "AddToCart" | "QualifiedLead" | "ViewContent";
  /** Chave de deduplicação na plataforma: o mesmo id nunca conta duas vezes. */
  eventId: string;
  occurredAt: Date;
  /** `null` no evento de etapa, que sai sem valor. */
  valueCents: number | null;
  currency: string;
}

/** O desfecho já classificado pelo canal, que é quem lê a resposta crua. */
export type ChannelConversionResult =
  | { outcome: "ok"; detail?: string }
  | { outcome: "retry"; detail: string; retryInMs?: number }
  | { outcome: "rejected"; detail: string };

/** O tradutor de formato de UM canal — e nada mais. */
export interface ChannelAdapter {
  provider: ChannelProvider;
  /** null = não há endereço possível para este contato neste canal. */
  resolveRecipient(input: RecipientInput): string | null;
  /**
   * O canal tem credencial para enviar? Perguntado ANTES de `send` porque
   * `{externalId:
   */
  isConfigured(): boolean;
  /** externalId null = canal não configurado (noop) ou resposta sem id reconhecível. */
  send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }>;
  /**
   * Códigos que o chamador grava em `metadata`/`error_code`. Vivem NO ADAPTER
   * porque carregam nome de provider, e o lint da Task 7 proíbe esse nome fora …
   */
  readonly codes: {
    notConfigured: string;
    sendFailed: string;
    unknownError: string;
    /**
     * O canal pediu para DESACELERAR — não é falha da mensagem: muitas para a
     * mesma pessoa (~10 por minuto, 131056 da plataforma) ou a conta limitada …
     */
    throttled?: string;
  };

  /**
   * URL da foto de perfil do contato, ou null quando não há (sem foto,
   * privacidade fechada, canal fora do ar).
   */
  fetchProfilePictureUrl?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string;
  }): Promise<string | null>;

  /**
   * Todas as formas sob as quais ESTE canal pode ter registrado a MESMA mensagem
   * que acabou de ser enviada — para reconhecer o eco do próprio envio quando ele …
   */
  echoExternalIds?(input: { externalId: string; recipient: string }): string[];

  /**
   * A forma CANÔNICA de gravar `messages.external_id` de uma mensagem que este
   * canal acabou de aceitar — a mesma que o `unique (organization_id …
   */
  canonicalExternalId?(externalId: string): string;

  /** O telefone por trás de um identificador opaco, quando o canal souber. */
  resolvePhoneForIdentity?(
    input: ChannelTenantScope & { sessionRef: string; identity: string },
  ): Promise<string | null>;

  /** O nome salvo na agenda do aparelho ligado a este canal, e o apelido do perfil. */
  resolveAddressBookName?(
    input: ChannelTenantScope & {
      sessionRef: string;
      phone: string | null;
      lid: string | null;
    },
  ): Promise<{ agenda: string | null; perfil: string | null } | null>;

  /**
   * O número, em dígitos, pelo qual este canal REGISTRA um telefone — `null`
   * quando não souber, quando o número não existir ou quando só houver …
   */
  resolveRegisteredPhone?(
    input: ChannelTenantScope & { sessionRef: string; phone: string },
  ): Promise<string | null>;

  /**
   * O telefone TEM conta nesta plataforma? Pergunta sem enviar nada — a
   * prospecção a faz antes de abordar uma empresa (`lib/prospecting/whatsapp.ts`).
   */
  numeroTemConta?(
    input: ChannelTenantScope & { sessionRef: string; phone: string },
  ): Promise<boolean | null>;

  /** Gestão das definições aprovadas — criar, editar, apagar. */
  templates?: ChannelTemplateOps;

  /**
   * Reporta uma venda à plataforma de anúncios PELO CANAL, quando o canal
   * intermediado já tem a ponte configurada do lado dele (o conjunto de dados …
   */
  reportConversion?(input: ChannelConversionInput): Promise<ChannelConversionResult>;

  /** Acende o "digitando…" na conversa do cliente. */
  signalTyping?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string;
    inboundExternalId: string | null;
  }): Promise<void>;

  /** Troca o texto de uma mensagem que o próprio atendente já enviou. */
  editMessage?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
    text: string;
  }): Promise<void>;

  /** Reage à mensagem existente; sem id retornado o transporte depende do eco. */
  sendReaction?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
    emoji: string;
  }): Promise<{ externalId: string | null }>;

  /** Apaga para todos uma mensagem enviada. Mesmo contrato de `editMessage`. */
  revokeMessage?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
  }): Promise<void>;

  /**
   * Publica uma IMAGEM no Status do número (#3397) — o recado que some em 24h,
   * visível só para o público escolhido.
   */
  publishStatus?(input: PublishStatusInput): Promise<{ externalId: string | null; incerto?: true }>;

  /** A conexão está de pé AGORA? Pergunta feita ao transporte, não ao banco. */
  checkHealth?(input: ChannelTenantScope & { sessionRef: string }): Promise<ChannelHealth>;

  /**
   * Uma PÁGINA da agenda de contatos do APARELHO pareado — o que o número da
   * empresa salvou no celular (`limit`/`offset`, com ordenação fixa lá dentro …
   */
  listPhonebook?(input: ChannelTenantScope & {
    sessionRef: string;
    limit: number;
    offset: number;
  }): Promise<ContatoDoAparelho[]>;

  /** Grupos do número. Ausente = o canal não lista grupos. */
  listGroups?(input: { sessionRef: string }): Promise<ChannelGroup[]>;

  /** Liga/desliga o recebimento de grupos na sessão; `true` só com a troca confirmada. */
  setGroupIntake?(input: { sessionRef: string; receive: boolean }): Promise<boolean>;

  /**
   * Envia uma DEFINIÇÃO APROVADA — o único caminho de volta quando a janela de
   * 24h fechou.
   */
  /** Baixa a mídia que o cliente MANDOU, para persistir os bytes. */
  fetchInboundMedia?(input: ChannelTenantScope & {
    sessionRef: string;
    /** A URL como o provider a anunciou. Cada canal sabe o que fazer com ela. */
    url: string;
    /** Mime declarado no webhook, quando houve. Dica, não verdade. */
    hintMime?: string | null;
  }): Promise<FetchedMedia>;

  sendTemplate?(input: ChannelTenantScope & {
    beforeSend?: () => Promise<void>;
    sessionRef: string;
    to: string;
    providerConversationId?: string | null;
    name: string;
    language: string;
    /** Valores dos `{{n}}`, na ordem em que a definição os declara. */
    values: Record<string, string>;
    /**
     * O contrato que o pré-voo conferiu (`conferirDefinicao`), quando o espelho
     * tem a definição.
     */
    contrato?: TemplateContract | null;
  }): Promise<{ externalId: string | null }>;
}

/** O que o transporte respondeu quando perguntamos se está de pé. */
export interface ChannelHealth {
  /** Deu para perguntar? `false` = transporte inalcançável, não canal caído. */
  reachable: boolean;
  /** Estado relatado pelo transporte; `null` quando não deu para perguntar. */
  status: string | null;
  /** Detalhe do erro, para o corpo do aviso. Nunca credencial. */
  detail: string | null;
  /**
   * Defeitos do número de pé que esta sonda não mediu (campo ausente ou `null`):
   * não abrem aviso, e também não fecham o que está aberto.
   */
  defeitosSemMedida?: DefeitoDoNumero["tipo"][];
}

/** Definição aprovada, na forma NEUTRA — sem o vocabulário de nenhum provider. */
export interface ChannelTemplate {
  name: string;
  language: string;
  /** Vocabulário ABERTO: a plataforma cria estado novo sem avisar. */
  status: string;
  category: string | null;
  /** Payload cru como a plataforma o devolveu — a entrada de quem deriva contrato. */
  components: unknown[];
  rejectedReason?: string | null;
  parameterFormat?: string | null;
}

export interface ChannelTemplateDraft {
  name: string;
  language: string;
  category: "AUTHENTICATION" | "MARKETING" | "UTILITY";
  components: unknown[];
  parameterFormat?: "POSITIONAL" | "NAMED";
}

export interface ChannelTemplateOps {
  list(input: ChannelTenantScope & { sessionRef: string }): Promise<ChannelTemplate[]>;
  create(
    input: ChannelTenantScope & { sessionRef: string; draft: ChannelTemplateDraft },
  ): Promise<ChannelTemplate>;
  /**
   * Edição é PARCIAL e limitada pela plataforma: nome, idioma e categoria de um
   * template já aprovado normalmente não mudam — o que se edita é o corpo, e a …
   */
  update(input: ChannelTenantScope & {
    sessionRef: string;
    name: string;
    /**
     * OBRIGATÓRIO: com variantes de idioma, o PATCH por nome do provedor
     * intermediado exige `language` no corpo (changelog de 28/08/2026) — sem ele …
     */
    language: string;
    patch: Partial<Pick<ChannelTemplateDraft, "components" | "category">>;
  }): Promise<ChannelTemplate>;
  /** ⚠️ `language` é OBRIGATÓRIO aqui por segurança, não por exigência da API: */
  remove(
    input: ChannelTenantScope & { sessionRef: string; name: string; language: string },
  ): Promise<void>;
}
