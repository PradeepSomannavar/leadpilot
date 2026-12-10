import type { MessageProvider } from "./types";

export type TemplateSource = "oficial" | "parceiro" | "graph";

const SOURCE: Record<MessageProvider, TemplateSource | null> = {
  waha: null,
  meta_cloud: "oficial",
  zernio: "parceiro",
  zernio_social: null,
  datafy: "graph",
  telegram: null,
};

export function templateSource(provider: string | null | undefined): TemplateSource | null {
  if (!provider) return null;
  return SOURCE[provider as MessageProvider] ?? null;
}

export function templateRoute(source: TemplateSource): string {
  if (source === "parceiro") return "/api/v1/channels/partner/templates";
  if (source === "graph") return "/api/v1/channels/graph-partner/templates";
  return "/api/v1/channels/templates";
}

export function templatesView(sourceLocal: TemplateSource): string {
  return `/app/connections?aba=${sourceLocal}&sub=templates`;
}
