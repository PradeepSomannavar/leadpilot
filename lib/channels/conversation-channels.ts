import { SOCIAL_NETWORKS } from "./social/catalog";

export const CONVERSATION_CHANNELS = [
  "whatsapp",
  "telegram",
  ...SOCIAL_NETWORKS.filter((network) => network.inbox).map((networkLocal) => networkLocal.id),
] as const satisfies readonly string[];

export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number];

export function isConversationChannel(value: string | null | undefined): boolean {
  return typeof value === "string" && (CONVERSATION_CHANNELS as readonly string[]).includes(value);
}
