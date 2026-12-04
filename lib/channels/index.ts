import { datafyAdapter } from "./adapters/datafy";
import { metaCloudAdapter } from "./adapters/meta-cloud";
import { telegramAdapter } from "./adapters/telegram";
import { wahaAdapter } from "./adapters/waha";
import { socialAdapter } from "./social/adapter";
import { zernioAdapter } from "./adapters/zernio";
import type { ChannelAdapter, ChannelProvider, MessageProvider } from "./types";

const ADAPTERS: Record<MessageProvider, ChannelAdapter | null> = {
  waha: wahaAdapter,
  meta_cloud: metaCloudAdapter,
  zernio: zernioAdapter,
  zernio_social: socialAdapter,
  datafy: datafyAdapter,
  telegram: telegramAdapter,
};

/**
 * Fail-closed: provider sem adapter (ou fora da matriz) lança em vez de cair no
 * WAHA por default. Enviar pelo canal errado é pior que não enviar.
 */
export function getAdapter(provider: ChannelProvider): ChannelAdapter {
  const adapter = ADAPTERS[provider as MessageProvider];
  if (!adapter) throw new Error(`unknown_channel_provider: ${provider}`);
  return adapter;
}

export function providersThatVerifyNumber(): MessageProvider[] {
  return (Object.keys(ADAPTERS) as MessageProvider[]).filter(
    (p) => typeof ADAPTERS[p]?.numeroTemConta === "function",
  );
}

export {
  capabilitiesOf,
  CHANNEL_CAPABILITIES,
  DEFAULT_CHANNEL_PROVIDER,
  MESSAGE_PROVIDERS,
  NON_MESSAGING_PROVIDERS,
  isKnownNonMessagingChannel,
  carriesMessages,
} from "./capabilities";
export { CHANNEL_SESSION_REF_COLUMNS, resolveSessionRef } from "./session-ref";
export type { ChannelSessionRef } from "./session-ref";
export type {
  ChannelAdapter,
  ChannelCapabilities,
  ChannelProvider,
  ContatoDoAparelho,
  MessageProvider,
  OutboundEnvelope,
  OutboundKind,
  OutboundMedia,
  RecipientInput,
} from "./types";
