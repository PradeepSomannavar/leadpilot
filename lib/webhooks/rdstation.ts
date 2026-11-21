/** Normalizador dedicado do RD Station — irmão de `lib/webhooks/respondi.ts`. */
import type { MappedLead } from "@/lib/webhooks/inbound";
import { ehChaveDeAnuncio, normalizePhoneBR } from "@/lib/webhooks/inbound";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** String não-vazia (trim) ou null. */
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * `leads[0]` resolvido. Aceita `leads` como array OU, defensivamente, como
 * string JSON que parseia para um array (form-urlencoded, ou provedor que …
 */
function primeiroLead(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload)) return null;
  let leads: unknown = payload.leads;
  if (typeof leads === "string") {
    const s = leads.trim();
    if (!s) return null;
    try {
      leads = JSON.parse(s);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(leads) || leads.length === 0) return null;
  const first = leads[0];
  return isRecord(first) ? first : null;
}

/** O `content` de `first_conversion` / `last_conversion`, ou `{}`. */
function conversaoContent(
  lead: Record<string, unknown>,
  qual: "first_conversion" | "last_conversion",
): Record<string, unknown> {
  const c = lead[qual];
  if (!isRecord(c)) return {};
  return isRecord(c.content) ? c.content : {};
}

/** `__cdp__original_event.event_uuid` — o identificador por CONVERSÃO (last primeiro). */
function cdpEventUuid(lead: Record<string, unknown>): string | null {
  for (const qual of ["last_conversion", "first_conversion"] as const) {
    const cdp = conversaoContent(lead, qual).__cdp__original_event;
    if (isRecord(cdp)) {
      const u = str(cdp.event_uuid);
      if (u) return u;
    }
  }
  return null;
}

export interface RdStationPayloadShape {
  leads: unknown;
}

/** True só quando o payload tem a forma inconfundível do RD Station: */
export function isRdStationPayload(payload: unknown): payload is RdStationPayloadShape {
  const lead = primeiroLead(payload);
  if (!lead) return false;
  const temConversao =
    isRecord(lead.first_conversion) || isRecord(lead.last_conversion);
  const temIdentidadeRd =
    typeof lead.id === "string" &&
    ("name" in lead || "email" in lead || "mobile_phone" in lead || "personal_phone" in lead);
  return temConversao || temIdentidadeRd;
}

export interface RdStationMapped extends MappedLead {
  externalId: string | null;
}

/**
 * Extrai identidade + metadados seguros do envelope RD. Puro, sem I/O.
 * Reusa `normalizePhoneBR` — o telefone chega mascarado ("+55 (32) 9922-8971").
 */
export function mapRdStationPayload(payload: unknown): RdStationMapped {
  const lead = primeiroLead(payload) ?? {};
  const first = conversaoContent(lead, "first_conversion");
  const last = conversaoContent(lead, "last_conversion");

  const name = str(lead.name) ?? str(last.Nome) ?? str(first.Nome);
  const email =
    str(lead.email) ?? str(last.email_lead) ?? str(first.email_lead);
  const phoneRaw =
    str(lead.mobile_phone) ??
    str(lead.personal_phone) ??
    str(last.Celular) ??
    str(first.Celular) ??
    str(lead.phone);

  const custom_fields: Record<string, string> = {};
  const setCf = (k: string, v: string | null): void => {
    if (v !== null) custom_fields[k] = v;
  };
  // Só metadados úteis e seguros — nada de traffic_source/user_agent/blobs.
  setCf("rd_lead_id", str(lead.id));
  setCf("rd_lead_uuid", str(lead.uuid));
  setCf("rd_lead_stage", str(lead.lead_stage));
  setCf("rd_public_url", str(lead.public_url));
  setCf("rd_number_conversions", str(lead.number_conversions));
  setCf(
    "rd_conversion_identifier",
    str(last.conversion_identifier) ??
      str(first.conversion_identifier) ??
      str(last.identificador) ??
      str(first.identificador),
  );
  setCf("rd_conversion_url", str(last.conversion_url) ?? str(first.conversion_url));
  const evtUuid = cdpEventUuid(lead);
  setCf("rd_event_uuid", evtUuid);

  const leadId = str(lead.id);
  const externalId = evtUuid
    ? `rdstation:evt:${evtUuid}`
    : leadId
      ? `rdstation:lead:${leadId}`
      : null;

  return {
    name,
    phone: normalizePhoneBR(phoneRaw),
    email,
    custom_fields,
    source_metadata: chavesDeAnuncio(lead, first, last),
    externalId,
  };
}

/**
 * As chaves de anúncio do envelope do RD (issue #3149) — o clique com que a
 * pessoa chegou, e não o que ela respondeu.
 */
function chavesDeAnuncio(
  ...origens: Array<Record<string, unknown>>
): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (const origem of origens) {
    for (const [chave, bruto] of Object.entries(origem)) {
      if (!ehChaveDeAnuncio(chave)) continue;
      const valor =
        str(bruto) ?? (typeof bruto === "number" ? String(bruto) : null);
      if (valor !== null) metadata[chave.trim().toLowerCase()] = valor;
    }
  }
  return metadata;
}
