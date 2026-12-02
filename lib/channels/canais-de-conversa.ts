import { SOCIAL_NETWORKS } from "./social/catalog";

export const CANAIS_DE_CONVERSA = [
  "whatsapp",
  "telegram",
  ...SOCIAL_NETWORKS.filter((network) => network.inbox).map((networkLocal) => networkLocal.id),
] as const satisfies readonly string[];

export type CanalDeConversa = (typeof CANAIS_DE_CONVERSA)[number];

export function ehCanalDeConversa(value: string | null | undefined): boolean {
  return typeof value === "string" && (CANAIS_DE_CONVERSA as readonly string[]).includes(value);
}
