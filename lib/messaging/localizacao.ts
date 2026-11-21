/** Localização compartilhada pelo cliente — a parte AGNÓSTICA. */

import { textoDoEnderecoAproximado, type EnderecoAproximado } from "@/lib/mapas/geocodificacao";

export interface Localizacao {
  latitude: number;
  longitude: number;
  /** Nome do lugar, quando o cliente escolheu um ponto com nome. */
  nome?: string | null;
  /** Endereço escrito, quando o WhatsApp o anexou ao pino. */
  endereco?: string | null;
  /**
   * Rua, cidade e região que o Google deu para as coordenadas, quando a
   * organização cadastrou a chave de Mapas (`lib/mapas/credencial.ts`). …
   */
  aproximado?: EnderecoAproximado | null;
}

const CAMPOS_DO_APROXIMADO = ["rua", "cidade", "regiao"] as const;

function lerAproximado(bruto: unknown): EnderecoAproximado | null {
  if (!bruto || typeof bruto !== "object") return null;
  const o = bruto as Record<string, unknown>;
  const lido: EnderecoAproximado = {};
  for (const campo of CAMPOS_DO_APROXIMADO) {
    const v = texto(o[campo]);
    if (v) lido[campo] = v;
  }
  return Object.keys(lido).length > 0 ? lido : null;
}

function numero(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Lê coordenadas de um objeto cru (payload do canal ou `metadata.location`).
 * Fora da faixa da Terra é `null`:
 */
export function lerLocalizacao(bruto: unknown): Localizacao | null {
  if (!bruto || typeof bruto !== "object") return null;
  const o = bruto as Record<string, unknown>;
  const latitude = numero(o.latitude ?? o.lat);
  const longitude = numero(o.longitude ?? o.lng ?? o.lon);
  if (latitude === null || longitude === null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  // (0, 0) é o valor que um cliente de mapa manda quando não sabe onde está.
  if (latitude === 0 && longitude === 0) return null;
  const nome = texto(o.name ?? o.nome);
  const endereco = texto(o.address ?? o.endereco);
  const aproximado = lerAproximado(o.aproximado);
  return {
    latitude,
    longitude,
    ...(nome ? { nome } : {}),
    ...(endereco ? { endereco } : {}),
    ...(aproximado ? { aproximado } : {}),
  };
}

/** Link que abre o ponto no mapa — no celular, abre o app de mapas. */
export function linkDoMapa(loc: Localizacao): string {
  return `https://maps.google.com/?q=${loc.latitude},${loc.longitude}`;
}

/**
 * O `body` da mensagem de localização. É o que o agente lê e o que aparece na
 * prévia da lista de conversas — então leva o link, que é a parte útil, e o …
 */
export function corpoDaLocalizacao(loc: Localizacao): string {
  const aproximado = loc.aproximado ? textoDoEnderecoAproximado(loc.aproximado) : "";
  const partes = [loc.nome, loc.endereco, aproximado ? `${aproximado} (aprox.)` : null].filter(
    (p): p is string => Boolean(p),
  );
  return `📍 ${[...partes, linkDoMapa(loc)].join(" — ")}`;
}

/** A localização de uma mensagem já gravada, quando ela tem uma. */
export function localizacaoDaMensagem(m: {
  type?: string | null;
  metadata?: Record<string, unknown> | null;
}): Localizacao | null {
  if (m.type !== "location") return null;
  return lerLocalizacao(m.metadata?.location);
}
