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

const FIELDS_OF_APPROXIMATE = ["rua", "cidade", "regiao"] as const;

function readApproximate(raw: unknown): EnderecoAproximado | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const read: EnderecoAproximado = {};
  for (const field of FIELDS_OF_APPROXIMATE) {
    const v = text(o[field]);
    if (v) read[field] = v;
  }
  return Object.keys(read).length > 0 ? read : null;
}

function number(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Lê coordenadas de um objeto cru (payload do canal ou `metadata.location`).
 * Fora da faixa da Terra é `null`:
 */
export function lerLocalizacao(raw: unknown): Localizacao | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const latitude = number(o.latitude ?? o.lat);
  const longitude = number(o.longitude ?? o.lng ?? o.lon);
  if (latitude === null || longitude === null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  // (0, 0) é o valor que um cliente de mapa manda quando não sabe onde está.
  if (latitude === 0 && longitude === 0) return null;
  const name = text(o.name ?? o.nome);
  const address = text(o.address ?? o.endereco);
  const approximate = readApproximate(o.aproximado);
  return {
    latitude,
    longitude,
    ...(name ? { nome: name } : {}),
    ...(address ? { endereco: address } : {}),
    ...(approximate ? { aproximado: approximate } : {}),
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
  const approximate = loc.aproximado ? textoDoEnderecoAproximado(loc.aproximado) : "";
  const parts = [loc.nome, loc.endereco, approximate ? `${approximate} (aprox.)` : null].filter(
    (p): p is string => Boolean(p),
  );
  return `📍 ${[...parts, linkDoMapa(loc)].join(" — ")}`;
}

/** A localização de uma mensagem já gravada, quando ela tem uma. */
export function localizacaoDaMensagem(m: {
  type?: string | null;
  metadata?: Record<string, unknown> | null;
}): Localizacao | null {
  if (m.type !== "location") return null;
  return lerLocalizacao(m.metadata?.location);
}
