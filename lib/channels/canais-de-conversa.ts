import { SOCIAL_NETWORKS } from "./social/catalog";

/** O QUE PODE SER GRAVADO EM `conversations.channel`. */
export const CANAIS_DE_CONVERSA = [
  "whatsapp",
  "telegram",
  ...SOCIAL_NETWORKS.filter((rede) => rede.inbox).map((rede) => rede.id),
] as const satisfies readonly string[];

export type CanalDeConversa = (typeof CANAIS_DE_CONVERSA)[number];

/** `true` quando este valor pode ir para `conversations.channel`. */
export function ehCanalDeConversa(valor: string | null | undefined): boolean {
  return typeof valor === "string" && (CANAIS_DE_CONVERSA as readonly string[]).includes(valor);
}
