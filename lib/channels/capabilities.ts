import type { ChannelCapabilities, ChannelProvider, ProviderDeMensagem } from "./types";

export type { ChannelProvider, ChannelCapabilities, ProviderDeMensagem };

export const CHANNEL_CAPABILITIES: Record<ProviderDeMensagem, ChannelCapabilities> = {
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
export const CANAIS_QUE_RESPONDEM_ANTES: readonly string[] = [CHANNEL_PROVIDER_ZERNIO];
export const CHANNEL_PROVIDER_DATAFY: ChannelProvider = "datafy";
export const CHANNEL_PROVIDER_WACALLS: ChannelProvider = "wacalls";
export const CHANNEL_PROVIDER_TELEGRAM: ChannelProvider = "telegram";

export const PROVIDER_EM_QUE_O_NUMERO_E_A_CONEXAO: ChannelProvider = CHANNEL_PROVIDER_WAHA;

export const PROVIDERS_DE_MENSAGEM = [
  "waha",
  "meta_cloud",
  "zernio",
  "zernio_social",
  "datafy",
  "telegram",
] as const satisfies readonly ProviderDeMensagem[];

export const PROVIDERS_DE_TELEFONE = [
  "waha",
  "meta_cloud",
  "zernio",
  "datafy",
] as const satisfies readonly Exclude<(typeof PROVIDERS_DE_MENSAGEM)[number], "zernio_social" | "telegram">[];

export function transportaMensagem(provider: string | null | undefined): boolean {
  return (PROVIDERS_DE_MENSAGEM as readonly string[]).includes(provider ?? "");
}

export function recusaNotaDeVoz(provider: string | null | undefined): boolean {
  if (!transportaMensagem(provider)) return false;
  return CHANNEL_CAPABILITIES[provider as ProviderDeMensagem].voiceNote === "none";
}

export const PROVIDERS_SEM_MENSAGEM = ["wacalls"] as const;

type ProviderNotClassified = Exclude<
  ChannelProvider,
  (typeof PROVIDERS_DE_MENSAGEM)[number] | (typeof PROVIDERS_SEM_MENSAGEM)[number]
>;
const _everyProviderWasClassified: ProviderNotClassified extends never ? true : never = true;
void _everyProviderWasClassified;

export function canalConhecidoSemMensagem(provider: string | null | undefined): boolean {
  return (PROVIDERS_SEM_MENSAGEM as readonly string[]).includes(provider ?? "");
}

const PROVIDERS_WITHOUT_CAMPAIGN = ["telegram"] as const satisfies readonly ProviderDeMensagem[];

export const CANAL_DE_CAMPANHA_EMAIL = "email";

export type ModoDeCampanha = "text" | "template" | "email";

export function modoDeCampanhaDoCanal(
  provider: string | null | undefined,
): ModoDeCampanha | null {
  if (provider === CANAL_DE_CAMPANHA_EMAIL) return "email";
  if (!transportaMensagem(provider)) return null;
  if ((PROVIDERS_WITHOUT_CAMPAIGN as readonly string[]).includes(provider ?? "")) return null;
  try {
    const caps = capabilitiesOf(provider as ProviderDeMensagem);
    if (caps.freeformOutsideWindow) return "text";
    if (caps.requiresTemplates) return "template";
    return null;
  } catch {
    return null;
  }
}

export function canalTemRiscoDeBanimento(provider: string | null | undefined): boolean {
  if (!transportaMensagem(provider)) return true;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).banRisk;
  } catch {
    return true;
  }
}

export function canalTemTransmissao(provider: string | null | undefined): boolean {
  if (!transportaMensagem(provider)) return false;
  try {
    return capabilitiesOf(provider as ProviderDeMensagem).transmissao;
  } catch {
    return false;
  }
}

export function capabilitiesOf(provider: ChannelProvider): ChannelCapabilities {
  const caps = CHANNEL_CAPABILITIES[provider as ProviderDeMensagem];
  // Fail-closed: provider fora da matriz não herda o default do WAHA. O tipo
  // barra em compilação; isto barra o que vem do banco em runtime.
  if (!caps) throw new Error(`unknown_channel_provider: ${provider}`);
  return caps;
}
