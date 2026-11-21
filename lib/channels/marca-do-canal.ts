/** A IDENTIDADE VISUAL de cada rede — um lugar só (issue #4094). */
import type { Icon as PhosphorIcon } from "@phosphor-icons/react";

import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { InstagramLogo, MessengerLogo, TelegramLogo, WhatsappLogo } from "@/lib/ui/icons";

/** As redes que o produto sabe desenhar. Rede nova entra aqui E em `channelBrand`. */
export type CanalConhecido = "whatsapp" | "instagram" | "messenger" | "telegram";

export interface MarcaDeCanal {
  /** `unknown` é o fallback: sem ícone, cor neutra, rótulo genérico. */
  id: CanalConhecido | "unknown";
  /** Nome da rede. Para o fallback é a chave "Canal" do dicionário. */
  rotulo: string;
  /** Token de cor do tema (`var(--color-canal-…)` ou o neutro de borda). */
  cor: string;
  Icone: PhosphorIcon | null;
}

const MARCAS: Record<CanalConhecido, MarcaDeCanal> = {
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

/** Sem marca: canal desconhecido, ausente, ou rede que ainda não tem cor. */
const SEM_MARCA: MarcaDeCanal = {
  id: "unknown",
  rotulo: "Channel",
  cor: "var(--color-text-muted)",
  Icone: null,
};

/** Identidade de um canal pelo id da rede; qualquer outra coisa cai no neutro. */
export function marcaDoCanal(canal?: string | null): MarcaDeCanal {
  if (!canal) return SEM_MARCA;
  // `hasOwnProperty.call` e não `MARCAS[canal]`: a string vem do banco e
  // `"constructor"`/`"toString"` alcançariam o protótipo, devolvendo um objeto …
  if (!Object.prototype.hasOwnProperty.call(MARCAS, canal)) return SEM_MARCA;
  return MARCAS[canal as CanalConhecido];
}

/**
 * O que o leitor de tela anuncia. Cor não é informação acessível: o nome do
 * canal viaja em TEXTO, ao lado do ícone (que fica `aria-hidden`).
 */
export function rotuloAcessivelDoCanal(marca: MarcaDeCanal, idioma: Idioma): string {
  const nome = traduzir(marca.rotulo, idioma);
  if (marca.id === "unknown") return nome;
  return `${traduzir("Channel", idioma)}: ${nome}`;
}
