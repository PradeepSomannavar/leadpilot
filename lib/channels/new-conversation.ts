import { carriesMessages } from "./capabilities";
import { channelDisabled } from "./desativado";
import { readChannelState } from "./state";
import { isE2ESessionName } from "./sessions-e2e";

export interface ObservedChannel {
  id: string;
  provider?: string | null;
  status?: string | null;
  waha_session_name?: string | null;
  metadata?: Record<string, unknown> | null;
  phone_number?: string | null;
  archived_at?: string | null;
}

export function candidatesForNewConversation<T extends ObservedChannel>(
  channels: readonly T[] | undefined | null,
): T[] {
  if (!Array.isArray(channels)) return [];
  return channels.filter(
    (c) =>
      carriesMessages(c.provider) &&
      !!c.phone_number &&
      !c.archived_at &&
      !channelDisabled(c.metadata ?? null) &&
      !isE2ESessionName(c.waha_session_name ?? null),
  );
}

export function eligibleForNewConversation<T extends ObservedChannel>(
  candidates: readonly T[],
): T[] {
  return candidates.filter((c) => readChannelState(c.status).utilizavel);
}

const LABEL_OF_TYPE: Record<string, string> = {
  waha: "WAHA (QR Code)",
  meta_cloud: "Meta Cloud API",
  zernio: "Zernio",
  datafy: "Datafy",
};

export function channelTypeLabel(provider: string | null | undefined): string | null {
  if (!provider) return null;
  return LABEL_OF_TYPE[provider] ?? null;
}
