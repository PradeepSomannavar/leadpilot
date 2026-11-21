import type { OrigemDoNascimento } from "@/lib/leads/nascimento-do-lead";

import { SOCIAL_NETWORKS } from "./social/catalog";

/** DE ONDE O NEGÓCIO VEIO, dito pelo canal da conversa que o fez nascer. */
export const ORIGEM_DO_WHATSAPP: OrigemDoNascimento = {
  rotulo: "WhatsApp",
  source: "whatsapp",
  motivo: "first message received on WhatsApp",
};

/**
 * O negócio que nasce quando quem ATENDE fala primeiro — pelo celular
 * conectado ao WAHA (issue #2448).
 */
export const ORIGEM_DO_WHATSAPP_OPERADOR: OrigemDoNascimento = {
  rotulo: "WhatsApp",
  source: "whatsapp_operador",
  motivo: "first message sent from the phone",
};

export function origemDoNegocioPeloCanal(canal: string | null | undefined): OrigemDoNascimento {
  // O bot do Telegram não está no catálogo do parceiro (lá o Telegram é rede do
  // intermediário, com `inbox:
  if (canal === "telegram") {
    return {
      rotulo: "Telegram",
      source: "telegram",
      motivo: "first message received on Telegram",
    };
  }
  const rede = SOCIAL_NETWORKS.find((r) => r.inbox && r.id === canal);
  if (!rede) return ORIGEM_DO_WHATSAPP;
  return {
    rotulo: rede.label,
    source: rede.id,
    motivo: `first message received on ${rede.label}`,
  };
}
