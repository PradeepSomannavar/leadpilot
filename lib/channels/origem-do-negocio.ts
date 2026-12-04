import type { OrigemDoNascimento } from "@/lib/leads/nascimento-do-lead";

import { SOCIAL_NETWORKS } from "./social/catalog";

export const WHATSAPP_SOURCE: OrigemDoNascimento = {
  rotulo: "WhatsApp",
  source: "whatsapp",
  motivo: "first message received on WhatsApp",
};

export const OPERATOR_WHATSAPP_SOURCE: OrigemDoNascimento = {
  rotulo: "WhatsApp",
  source: "whatsapp_operador",
  motivo: "first message sent from the phone",
};

export function dealSourceFromChannel(channel: string | null | undefined): OrigemDoNascimento {
  if (channel === "telegram") {
    return {
      rotulo: "Telegram",
      source: "telegram",
      motivo: "first message received on Telegram",
    };
  }
  const network = SOCIAL_NETWORKS.find((r) => r.inbox && r.id === channel);
  if (!network) return WHATSAPP_SOURCE;
  return {
    rotulo: network.label,
    source: network.id,
    motivo: `first message received on ${network.label}`,
  };
}
