
import { approximateAddressText, type ApproximateAddress } from "@/lib/maps/geocodificacao";

export interface Location {
  latitude: number;
  longitude: number;
  nome?: string | null;
  endereco?: string | null;
  aproximado?: ApproximateAddress | null;
}

const FIELDS_OF_APPROXIMATE = ["rua", "cidade", "regiao"] as const;

function readApproximate(raw: unknown): ApproximateAddress | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const read: ApproximateAddress = {};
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

export function readLocation(raw: unknown): Location | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const latitude = number(o.latitude ?? o.lat);
  const longitude = number(o.longitude ?? o.lng ?? o.lon);
  if (latitude === null || longitude === null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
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
export function mapLink(loc: Location): string {
  return `https://maps.google.com/?q=${loc.latitude},${loc.longitude}`;
}

export function locationBody(loc: Location): string {
  const approximate = loc.aproximado ? approximateAddressText(loc.aproximado) : "";
  const parts = [loc.nome, loc.endereco, approximate ? `${approximate} (aprox.)` : null].filter(
    (p): p is string => Boolean(p),
  );
  return `📍 ${[...parts, mapLink(loc)].join(" — ")}`;
}

export function messageLocation(m: {
  type?: string | null;
  metadata?: Record<string, unknown> | null;
}): Location | null {
  if (m.type !== "location") return null;
  return readLocation(m.metadata?.location);
}
