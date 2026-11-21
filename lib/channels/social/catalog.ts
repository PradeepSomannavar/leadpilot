/** As REDES que o produto conhece — e as PORTAS por onde cada uma é alcançável. */

/** As portas por onde uma rede social pode ser alcançada. */
export type PortaSocialId = "direta" | "intermediada";

export const SOCIAL_NETWORKS = [
  // O Instagram volta pelo modelo neutro: é a rede que o #965 espera, e a
  // conexão DIRETA vem primeiro porque a decisão do dono (15/set) é que o …
  { id: "instagram", label: "Instagram", inbox: true, portas: ["direta", "intermediada"] },
  { id: "facebook", label: "Facebook", inbox: true, portas: ["direta", "intermediada"] },
  { id: "linkedin", label: "LinkedIn", inbox: false, portas: ["intermediada"] },
  { id: "twitter", label: "X", inbox: false, portas: ["intermediada"] },
  { id: "tiktok", label: "TikTok", inbox: false, portas: ["intermediada"] },
  { id: "youtube", label: "YouTube", inbox: false, portas: ["intermediada"] },
  { id: "threads", label: "Threads", inbox: false, portas: ["intermediada"] },
  { id: "reddit", label: "Reddit", inbox: false, portas: ["intermediada"] },
  { id: "pinterest", label: "Pinterest", inbox: false, portas: ["intermediada"] },
  { id: "bluesky", label: "Bluesky", inbox: false, portas: ["intermediada"] },
  { id: "googlebusiness", label: "Google Business", inbox: false, portas: ["intermediada"] },
  { id: "telegram", label: "Telegram", inbox: false, portas: ["intermediada"] },
  { id: "snapchat", label: "Snapchat", inbox: false, portas: ["intermediada"] },
  { id: "discord", label: "Discord", inbox: false, portas: ["intermediada"] },
  { id: "slack", label: "Slack", inbox: false, portas: ["intermediada"] },
] as const satisfies readonly {
  id: string;
  label: string;
  inbox: boolean;
  portas: readonly PortaSocialId[];
}[];

export type SocialPlatform = (typeof SOCIAL_NETWORKS)[number]["id"];
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** Rede por id, sem inventar uma segunda tabela: é o mesmo array, indexado. */
export function redeSocial(plataforma: string): SocialNetwork | undefined {
  return SOCIAL_NETWORKS.find((rede) => rede.id === plataforma) as SocialNetwork | undefined;
}

/** O valor que a porta INTERMEDIADA grava em `channel_sessions.provider`. */
export const SOCIAL_PROVIDER = "zernio_social" as const;

/**
 * O nome do parceiro que opera a porta intermediada, para a tela que já o
 * mostrava ("Zernio") — cópia visível, mantida nesta fatia para não mudar …
 */
export const SOCIAL_PROVIDER_LABEL = "Zernio";

export const inboxSupported = (platform: string): boolean =>
  SOCIAL_NETWORKS.some((network) => network.id === platform && network.inbox);

export function socialMessageId(account: string, id: string): string {
  return `social:${account}:${id}`;
}
