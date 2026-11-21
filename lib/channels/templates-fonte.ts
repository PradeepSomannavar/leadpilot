/** De ONDE a tela busca as definições aprovadas de uma conversa. */
import type { ProviderDeMensagem } from "./types";

export type FonteDeTemplates = "oficial" | "parceiro" | "graph";

/** Qual rota serve as definições de cada canal. */
const FONTE: Record<ProviderDeMensagem, FonteDeTemplates | null> = {
  // Manda texto livre a qualquer hora: não há definição a listar, e um seletor
  // ali ofereceria solução para um problema que este canal não tem.
  waha: null,
  meta_cloud: "oficial",
  zernio: "parceiro",
  zernio_social: null,
  // Parceiro Graph-compatível: os modelos são os da Cloud API, servidos por uma
  // rota própria (host/token do parceiro).
  datafy: "graph",
  // Bot do Telegram (#3440): texto livre a qualquer hora, como o canal por QR —
  // não existe definição aprovada a listar, e um seletor ali ofereceria solução …
  telegram: null,
};

/** `null` quando este canal não trabalha com definições aprovadas. */
export function fonteDeTemplates(provider: string | null | undefined): FonteDeTemplates | null {
  if (!provider) return null;
  return FONTE[provider as ProviderDeMensagem] ?? null;
}

/** A rota que serve as definições desta fonte. */
export function rotaDeTemplates(fonte: FonteDeTemplates): string {
  if (fonte === "parceiro") return "/api/v1/channels/partner/templates";
  if (fonte === "graph") return "/api/v1/channels/graph-partner/templates";
  return "/api/v1/channels/templates";
}

/**
 * A TELA onde quem opera cria e edita as definições desta fonte (Conexões, aba
 * do canal, sub-aba de modelos).
 */
export function telaDeModelos(fonte: FonteDeTemplates): string {
  return `/app/connections?aba=${fonte}&sub=templates`;
}
