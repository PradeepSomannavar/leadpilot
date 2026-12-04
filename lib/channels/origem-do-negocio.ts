import type { OrigemDoNascimento } from "@/lib/leads/nascimento-do-lead";

import { SOCIAL_NETWORKS } from "./social/catalog";

export const ORIGEM_DO_WHATSAPP: OrigemDoNascimento = {
  rotulo: "WhatsApp",
  source: "whatsapp",
  motivo: "first message received on WhatsApp",
};

export const ORIGEM_DO_WHATSAPP_OPERADOR: OrigemDoNascimento = {
  rotulo: "WhatsApp",
  source: "whatsapp_operador",
  motivo: "first message sent from the phone",
};

export function origemDoNegocioPeloCanal(channel: string | null | undefined): OrigemDoNascimento {
  if (channel === "telegram") {
    return {
      rotulo: "Telegram",
      source: "telegram",
      motivo: "first message received on Telegram",
    };
  }
  const network = SOCIAL_NETWORKS.find((r) => r.inbox && r.id === channel);
  if (!network) return ORIGEM_DO_WHATSAPP;
  return {
    rotulo: network.label,
    source: network.id,
    motivo: `first message received on ${network.label}`,
  };
}
