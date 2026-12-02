import type { MappedLead } from "@/lib/webhooks/inbound";
import { ehChaveDeAnuncio, normalizePhoneBR } from "@/lib/webhooks/inbound";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function firstLead(payload: unknown): Record<string, unknown> | null {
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
function conversionContent(
  lead: Record<string, unknown>,
  which: "first_conversion" | "last_conversion",
): Record<string, unknown> {
  const c = lead[which];
  if (!isRecord(c)) return {};
  return isRecord(c.content) ? c.content : {};
}

function cdpEventUuid(lead: Record<string, unknown>): string | null {
  for (const whichLocal of ["last_conversion", "first_conversion"] as const) {
    const cdp = conversionContent(lead, whichLocal).__cdp__original_event;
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

export function isRdStationPayload(payload: unknown): payload is RdStationPayloadShape {
  const lead = firstLead(payload);
  if (!lead) return false;
  const hasConversion =
    isRecord(lead.first_conversion) || isRecord(lead.last_conversion);
  const hasIdentityRd =
    typeof lead.id === "string" &&
    ("name" in lead || "email" in lead || "mobile_phone" in lead || "personal_phone" in lead);
  return hasConversion || hasIdentityRd;
}

export interface RdStationMapped extends MappedLead {
  externalId: string | null;
}

export function mapRdStationPayload(payload: unknown): RdStationMapped {
  const lead = firstLead(payload) ?? {};
  const first = conversionContent(lead, "first_conversion");
  const last = conversionContent(lead, "last_conversion");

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
    source_metadata: keysOfAd(lead, first, last),
    externalId,
  };
}

function keysOfAd(
  ...sources: Array<Record<string, unknown>>
): Record<string, string> {
  const metadata: Record<string, string> = {};
  for (const source of sources) {
    for (const [key, raw] of Object.entries(source)) {
      if (!ehChaveDeAnuncio(key)) continue;
      const value =
        str(raw) ?? (typeof raw === "number" ? String(raw) : null);
      if (value !== null) metadata[key.trim().toLowerCase()] = value;
    }
  }
  return metadata;
}
