import type { ProviderDeMensagem } from "./types";

export type FonteDeTemplates = "oficial" | "parceiro" | "graph";

const SOURCE: Record<ProviderDeMensagem, FonteDeTemplates | null> = {
  waha: null,
  meta_cloud: "oficial",
  zernio: "parceiro",
  zernio_social: null,
  datafy: "graph",
  telegram: null,
};

export function fonteDeTemplates(provider: string | null | undefined): FonteDeTemplates | null {
  if (!provider) return null;
  return SOURCE[provider as ProviderDeMensagem] ?? null;
}

export function rotaDeTemplates(source: FonteDeTemplates): string {
  if (source === "parceiro") return "/api/v1/channels/partner/templates";
  if (source === "graph") return "/api/v1/channels/graph-partner/templates";
  return "/api/v1/channels/templates";
}

export function telaDeModelos(sourceLocal: FonteDeTemplates): string {
  return `/app/connections?aba=${sourceLocal}&sub=templates`;
}
