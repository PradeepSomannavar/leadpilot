import type { Icon as PhosphorIcon } from "@phosphor-icons/react";

import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { InstagramLogo, MessengerLogo, TelegramLogo, WhatsappLogo } from "@/lib/ui/icons";

export type KnownChannel = "whatsapp" | "instagram" | "messenger" | "telegram";

export interface ChannelBranding {
  id: KnownChannel | "unknown";
  rotulo: string;
  cor: string;
  Icone: PhosphorIcon | null;
}

const BRANDS: Record<KnownChannel, ChannelBranding> = {
  whatsapp: {
    id: "whatsapp",
    rotulo: "WhatsApp",
    cor: "var(--color-canal-whatsapp)",
    Icone: WhatsappLogo,
  },
  instagram: {
    id: "instagram",
    rotulo: "Instagram",
    cor: "var(--color-canal-instagram)",
    Icone: InstagramLogo,
  },
  messenger: {
    id: "messenger",
    rotulo: "Messenger",
    cor: "var(--color-canal-messenger)",
    Icone: MessengerLogo,
  },
  telegram: {
    id: "telegram",
    rotulo: "Telegram",
    cor: "var(--color-canal-telegram)",
    Icone: TelegramLogo,
  },
};

const WITHOUT_BRAND: ChannelBranding = {
  id: "unknown",
  rotulo: "Channel",
  cor: "var(--color-text-muted)",
  Icone: null,
};

export function channelBranding(channel?: string | null): ChannelBranding {
  if (!channel) return WITHOUT_BRAND;
  if (!Object.prototype.hasOwnProperty.call(BRANDS, channel)) return WITHOUT_BRAND;
  return BRANDS[channel as KnownChannel];
}

export function accessibleChannelLabel(brand: ChannelBranding, language: Idioma): string {
  const name = translate(brand.rotulo, language);
  if (brand.id === "unknown") return name;
  return `${translate("Channel", language)}: ${name}`;
}
