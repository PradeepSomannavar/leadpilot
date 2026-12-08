import type { ChannelCapabilities, ChannelProvider, MessageProvider } from "./types";

export type { ChannelProvider, ChannelCapabilities, MessageProvider };

export const CHANNEL_CAPABILITIES: Record<MessageProvider, ChannelCapabilities> = {
  waha: {
    freeformOutsideWindow: true,
    requiresTemplates: false,
    canManageTemplates: false,
    banRisk: true,
    minIntervalMs: null,
    voiceNote: "server-convert",
    groups: "full",
    costPerMessage: false,
    alteraMensagemEnviada: true,
    podeReagir: true,
    transmissao: false,
    phonebook: true,
    statusUpdates: true,
    reportaConversao: false,
  },
  meta_cloud: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    canManageTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: "opus-only",
    groups: "limited",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: true,
    transmissao: false,
    phonebook: false,
    statusUpdates: false,
    reportaConversao: false,
  },
  zernio_social: {
    freeformOutsideWindow: false,
    requiresTemplates: false,
    canManageTemplates: false,
    banRisk: false,
    minIntervalMs: 1000,
    voiceNote: "none",
    groups: "none",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: false,
    transmissao: false,
    phonebook: false,
    statusUpdates: false,
    reportaConversao: false,
  },
  zernio: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    canManageTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: "opus-only",
    groups: "limited",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: false,
    transmissao: true,
    phonebook: false,
    statusUpdates: false,
    reportaConversao: true,
  },
  datafy: {
    freeformOutsideWindow: false,
    requiresTemplates: true,
    canManageTemplates: true,
    banRisk: false,
    minIntervalMs: 6000,
    voiceNote: "opus-only",
    groups: "limited",
    costPerMessage: true,
    alteraMensagemEnviada: false,
    podeReagir: false,
    transmissao: false,
    phonebook: false,
    statusUpdates: false,
    reportaConversao: false,
  },
  telegram: {
    freeformOutsideWindow: true,
    requiresTemplates: false,
    canManageTemplates: false,
    banRisk: false,
    minIntervalMs: 1000,
    voiceNote: "none",
    groups: "none",
    costPerMessage: false,
    alteraMensagemEnviada: false,
    podeReagir: false,
    transmissao: false,
    phonebook: false,
    statusUpdates: false,
    reportaConversao: false,
  },
};

export const DEFAULT_CHANNEL_PROVIDER: ChannelProvider = "waha";

export const CHANNEL_PROVIDER_WAHA: ChannelProvider = "waha";
export const CHANNEL_PROVIDER_META: ChannelProvider = "meta_cloud";
export const CHANNEL_PROVIDER_SOCIAL: ChannelProvider = "zernio_social";
export const CHANNEL_PROVIDER_ZERNIO: ChannelProvider = "zernio";
export const REPLY_FIRST_CHANNELS: readonly string[] = [CHANNEL_PROVIDER_ZERNIO];
export const CHANNEL_PROVIDER_DATAFY: ChannelProvider = "datafy";
export const CHANNEL_PROVIDER_WACALLS: ChannelProvider = "wacalls";
export const CHANNEL_PROVIDER_TELEGRAM: ChannelProvider = "telegram";

export const PROVIDER_WHERE_NUMBER_IS_CONNECTION: ChannelProvider = CHANNEL_PROVIDER_WAHA;

export const MESSAGE_PROVIDERS = [
  "waha",
  "meta_cloud",
  "zernio",
  "zernio_social",
  "datafy",
  "telegram",
] as const satisfies readonly MessageProvider[];

export const PHONE_PROVIDERS = [
  "waha",
  "meta_cloud",
  "zernio",
  "datafy",
] as const satisfies readonly Exclude<(typeof MESSAGE_PROVIDERS)[number], "zernio_social" | "telegram">[];

export function carriesMessages(provider: string | null | undefined): boolean {
  return (MESSAGE_PROVIDERS as readonly string[]).includes(provider ?? "");
}

export function rejectsVoiceNote(provider: string | null | undefined): boolean {
  if (!carriesMessages(provider)) return false;
  return CHANNEL_CAPABILITIES[provider as MessageProvider].voiceNote === "none";
}

export const NON_MESSAGING_PROVIDERS = ["wacalls"] as const;

type ProviderNotClassified = Exclude<
  ChannelProvider,
  (typeof MESSAGE_PROVIDERS)[number] | (typeof NON_MESSAGING_PROVIDERS)[number]
>;
const _everyProviderWasClassified: ProviderNotClassified extends never ? true : never = true;
void _everyProviderWasClassified;

export function isKnownNonMessagingChannel(provider: string | null | undefined): boolean {
  return (NON_MESSAGING_PROVIDERS as readonly string[]).includes(provider ?? "");
}

const PROVIDERS_WITHOUT_CAMPAIGN = ["telegram"] as const satisfies readonly MessageProvider[];

export const EMAIL_CAMPAIGN_CHANNEL = "email";

export type CampaignMode = "text" | "template" | "email";

export function channelCampaignMode(
  provider: string | null | undefined,
): CampaignMode | null {
  if (provider === EMAIL_CAMPAIGN_CHANNEL) return "email";
  if (!carriesMessages(provider)) return null;
  if ((PROVIDERS_WITHOUT_CAMPAIGN as readonly string[]).includes(provider ?? "")) return null;
  try {
    const caps = capabilitiesOf(provider as MessageProvider);
    if (caps.freeformOutsideWindow) return "text";
    if (caps.requiresTemplates) return "template";
    return null;
  } catch {
    return null;
  }
}

export function channelHasBanRisk(provider: string | null | undefined): boolean {
  if (!carriesMessages(provider)) return true;
  try {
    return capabilitiesOf(provider as MessageProvider).banRisk;
  } catch {
    return true;
  }
}

export function channelSupportsBroadcast(provider: string | null | undefined): boolean {
  if (!carriesMessages(provider)) return false;
  try {
    return capabilitiesOf(provider as MessageProvider).transmissao;
  } catch {
    return false;
  }
}

export function capabilitiesOf(provider: ChannelProvider): ChannelCapabilities {
  const caps = CHANNEL_CAPABILITIES[provider as MessageProvider];
  // Fail-closed: provider fora da matriz não herda o default do WAHA. O tipo
  // barra em compilação; isto barra o que vem do banco em runtime.
  if (!caps) throw new Error(`unknown_channel_provider: ${provider}`);
  return caps;
}
