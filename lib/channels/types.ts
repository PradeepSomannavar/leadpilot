import type { SendMessageInput } from "@/lib/schemas";
import type { FetchedMedia } from "@/lib/messaging/media/types";
import type { OutboundMedia } from "@/lib/waha/media-send";
import type { TemplateContract } from "@/lib/channels/meta/template-contract";
import type { ContatoDoAparelho } from "@/lib/waha/client";
import type { DefeitoDoNumero } from "./defeito-do-numero";

export type { OutboundMedia, ContatoDoAparelho };

export type ChannelProvider =
  | "waha"
  | "meta_cloud"
  | "zernio"
  | "zernio_social"
  | "wacalls"
  | "datafy"
  | "telegram";

export type ProviderDeMensagem = Exclude<ChannelProvider, "wacalls">;

export interface ChannelCapabilities {
  freeformOutsideWindow: boolean;
  requiresTemplates: boolean;
  canManageTemplates: boolean;
  banRisk: boolean;
  minIntervalMs: number | null;
  voiceNote: "server-convert" | "opus-only" | "none";
  groups: "full" | "limited" | "none";
  costPerMessage: boolean;
  alteraMensagemEnviada: boolean;
  podeReagir: boolean;
  transmissao: boolean;
  phonebook: boolean;
  statusUpdates: boolean;
  reportaConversao: boolean;
}

export type OutboundKind = SendMessageInput["type"];

export interface RecipientInput {
  isGroup: boolean;
  groupChatId: string | null;
  phoneNumber: string | null | undefined;
  /** `contacts.wa_identity` (migration 0027): 'phone:+E164' | 'lid:<digits>' | null. */
  waIdentity: string | null | undefined;
  waLid?: string | null | undefined;
  ultimoRecebidoChatId?: string | null;
}

export interface OutboundContact {
  fullName: string;
  phoneNumber: string;
  whatsappId: string;
  vcard: string;
}

export interface ChannelGroup {
  chatId: string;
  subject: string | null;
}

export interface ChannelTenantScope {
  organizationId: string;
}

export interface OutboundEnvelope extends ChannelTenantScope {
  beforeSend?: () => Promise<void>;
  sessionRef: string;
  to: string;
  kind: OutboundKind;
  body?: string;
  media?: OutboundMedia;
  contact?: OutboundContact;
  providerConversationId?: string | null;
  replyToExternalId?: string | null;
}

export type PublicoDoStatus =
  | { tipo: "contatos";  numeros: string[] }
  | { tipo: "todos" };

export interface PublishStatusInput extends ChannelTenantScope {
  sessionRef: string;
  imagem: {
    mime: "image/jpeg" | "image/png";
    base64: string;
  };
  legenda?: string;
  publico: PublicoDoStatus;
}

export interface ChannelConversionInput extends ChannelTenantScope {
  sessionRef: string;
  providerConversationId: string | null;
  phone: string | null;
  event: "Purchase" | "InitiateCheckout" | "LeadSubmitted" | "AddToCart" | "QualifiedLead" | "ViewContent";
  eventId: string;
  occurredAt: Date;
  valueCents: number | null;
  currency: string;
}

export type ChannelConversionResult =
  | { outcome: "ok"; detail?: string }
  | { outcome: "retry"; detail: string; retryInMs?: number }
  | { outcome: "rejected"; detail: string };

export interface ChannelAdapter {
  provider: ChannelProvider;
  resolveRecipient(input: RecipientInput): string | null;
  isConfigured(): boolean;
  send(envelope: OutboundEnvelope): Promise<{ externalId: string | null }>;
  readonly codes: {
    notConfigured: string;
    sendFailed: string;
    unknownError: string;
    throttled?: string;
  };

  fetchProfilePictureUrl?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string;
  }): Promise<string | null>;

  echoExternalIds?(input: { externalId: string; recipient: string }): string[];

  canonicalExternalId?(externalId: string): string;

  resolvePhoneForIdentity?(
    input: ChannelTenantScope & { sessionRef: string; identity: string },
  ): Promise<string | null>;

  resolveAddressBookName?(
    input: ChannelTenantScope & {
      sessionRef: string;
      phone: string | null;
      lid: string | null;
    },
  ): Promise<{ agenda: string | null; perfil: string | null } | null>;

  resolveRegisteredPhone?(
    input: ChannelTenantScope & { sessionRef: string; phone: string },
  ): Promise<string | null>;

  numeroTemConta?(
    input: ChannelTenantScope & { sessionRef: string; phone: string },
  ): Promise<boolean | null>;

  templates?: ChannelTemplateOps;

  reportConversion?(input: ChannelConversionInput): Promise<ChannelConversionResult>;

  signalTyping?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string;
    inboundExternalId: string | null;
  }): Promise<void>;

  editMessage?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
    text: string;
  }): Promise<void>;

  sendReaction?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
    emoji: string;
  }): Promise<{ externalId: string | null }>;

  revokeMessage?(input: ChannelTenantScope & {
    sessionRef: string;
    recipient: string | null;
    externalId: string;
  }): Promise<void>;

  publishStatus?(input: PublishStatusInput): Promise<{ externalId: string | null; incerto?: true }>;

  checkHealth?(input: ChannelTenantScope & { sessionRef: string }): Promise<ChannelHealth>;

  listPhonebook?(input: ChannelTenantScope & {
    sessionRef: string;
    limit: number;
    offset: number;
  }): Promise<ContatoDoAparelho[]>;

  listGroups?(input: { sessionRef: string }): Promise<ChannelGroup[]>;

  setGroupIntake?(input: { sessionRef: string; receive: boolean }): Promise<boolean>;

  fetchInboundMedia?(input: ChannelTenantScope & {
    sessionRef: string;
    url: string;
    hintMime?: string | null;
  }): Promise<FetchedMedia>;

  sendTemplate?(input: ChannelTenantScope & {
    beforeSend?: () => Promise<void>;
    sessionRef: string;
    to: string;
    providerConversationId?: string | null;
    name: string;
    language: string;
    values: Record<string, string>;
    contrato?: TemplateContract | null;
  }): Promise<{ externalId: string | null }>;
}

export interface ChannelHealth {
  reachable: boolean;
  status: string | null;
  detail: string | null;
  defeitosSemMedida?: DefeitoDoNumero["tipo"][];
}

export interface ChannelTemplate {
  name: string;
  language: string;
  status: string;
  category: string | null;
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
  update(input: ChannelTenantScope & {
    sessionRef: string;
    name: string;
    language: string;
    patch: Partial<Pick<ChannelTemplateDraft, "components" | "category">>;
  }): Promise<ChannelTemplate>;
  /** ⚠️ `language` é OBRIGATÓRIO aqui por segurança, não por exigência da API: */
  remove(
    input: ChannelTenantScope & { sessionRef: string; name: string; language: string },
  ): Promise<void>;
}
