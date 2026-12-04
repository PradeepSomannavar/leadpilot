
export type SocialPortId = "direta" | "intermediada";

export const SOCIAL_NETWORKS = [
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
  portas: readonly SocialPortId[];
}[];

export type SocialPlatform = (typeof SOCIAL_NETWORKS)[number]["id"];
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

export function socialNetwork(platformLocal: string): SocialNetwork | undefined {
  return SOCIAL_NETWORKS.find((networkLocal) => networkLocal.id === platformLocal) as SocialNetwork | undefined;
}

export const SOCIAL_PROVIDER = "zernio_social" as const;

export const SOCIAL_PROVIDER_LABEL = "Zernio";

export const inboxSupported = (platform: string): boolean =>
  SOCIAL_NETWORKS.some((network) => network.id === platform && network.inbox);

export function socialMessageId(account: string, id: string): string {
  return `social:${account}:${id}`;
}
