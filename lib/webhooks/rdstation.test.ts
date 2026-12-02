import { describe, it, expect } from "vitest";

import { isRdStationPayload, mapRdStationPayload } from "@/lib/webhooks/rdstation";
import { extrairAtribuicaoDoInbound, mapInboundPayload } from "@/lib/webhooks/inbound";
import { isRespondiPayload } from "@/lib/webhooks/respondi";

function rdEnvelope(overrides?: {
  mobile_phone?: string | null;
  personal_phone?: string | null;
  phone?: string | null;
  name?: string | null;
  email?: string | null;
  celular?: string | null;
  eventUuid?: string | null;
  id?: string | null;
  withConversions?: boolean;
}): Record<string, unknown> {
  const o = overrides ?? {};
  const withConversions = o.withConversions ?? true;
  const eventUuid = o.eventUuid === undefined ? "22222222-2222-4222-8222-222222222222" : o.eventUuid;
  const mobile = o.celular === undefined ? "+55 (11) 98888-7777" : o.celular;
  const content = {
    event_type: "CONVERSION",
    identificador: "jardim-bela-aurora",
    conversion_identifier: "jardim-bela-aurora",
    conversion_url: "https://viver.example.com.br/jardim-bela-aurora",
    email_lead: o.email === undefined ? "maria.teste@example.com" : o.email,
    Nome: o.name === undefined ? "Maria Teste" : o.name,
    Celular: mobile,
    phone_lead: null,
    ...(eventUuid
      ? { __cdp__original_event: { event_uuid: eventUuid, event_batch_uuid: "33333333-3333-4333-8333-333333333333", event_type: "CONVERSION", event_family: "CDP" } }
      : {}),
  };
  const lead: Record<string, unknown> = {
    id: o.id === undefined ? "9999999999" : o.id,
    uuid: "11111111-1111-4111-8111-111111111111",
    name: o.name === undefined ? "Maria Teste" : o.name,
    email: o.email === undefined ? "maria.teste@example.com" : o.email,
    phone: o.phone === undefined ? null : o.phone,
    personal_phone: o.personal_phone === undefined ? null : o.personal_phone,
    mobile_phone: o.mobile_phone === undefined ? "+55 (11) 98888-7777" : o.mobile_phone,
    company: null,
    lead_stage: "Lead",
    public_url: "http://app.rdstation.com.br/leads/public/11111111-1111-4111-8111-111111111111",
    number_conversions: "2",
    custom_fields: {},
    ...(withConversions
      ? { first_conversion: { content }, last_conversion: { content } }
      : {}),
  };
  return { leads: [lead] };
}

const FLAT = {
  name: "Fulano Teste",
  email: "fulano@example.com",
  phone: "+55 11 97777-6666",
  utm_source: "instagram",
};

const RESPONDI = {
  form: { form_id: "9FiY9mrO", form_name: "Imobiliárias e Incorporadoras" },
  respondent: {
    respondent_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    answers: { "Qual é o seu nome?": "Cicrano", "Qual é o seu melhor e-mail?": "cicrano@example.com" },
  },
};

describe("isRdStationPayload — strict detection", () => {
  it("Recognizes leads[] envelopes with conversions", () => {
    expect(isRdStationPayload(rdEnvelope())).toBe(true);
  });

  it("Recognizes leads[] without conversions but with ID and identity", () => {
    expect(isRdStationPayload(rdEnvelope({ withConversions: false }))).toBe(true);
  });

  it("Defensively accepts leads as valid JSON STRING", () => {
    const env = rdEnvelope();
    const asString = { leads: JSON.stringify(env.leads) };
    expect(isRdStationPayload(asString)).toBe(true);
  });

  it("Invalid leads JSON returns false for generic fallback", () => {
    expect(isRdStationPayload({ leads: "[{unterminated" })).toBe(false);
  });

  it("FLAT payload is not RD", () => {
    expect(isRdStationPayload(FLAT)).toBe(false);
  });

  it("Respondi payload is not RD", () => {
    expect(isRdStationPayload(RESPONDI)).toBe(false);
  });

  it("Empty, missing or nonarray leads returns false", () => {
    expect(isRdStationPayload({ leads: [] })).toBe(false);
    expect(isRdStationPayload({ leads: null })).toBe(false);
    expect(isRdStationPayload({})).toBe(false);
    expect(isRdStationPayload({ leads: [{}] })).toBe(false);
  });
});

describe("mapRdStationPayload — identity extraction", () => {
  it("Real RD name, email and mobile_phone extract all three", () => {
    const m = mapRdStationPayload(rdEnvelope());
    expect(m.name).toBe("Maria Teste");
    expect(m.email).toBe("maria.teste@example.com");
    expect(m.phone).toBe("+5511988887777");
  });

  it("Phone priority: mobile_phone > personal_phone > Celular > phone", () => {
    const m = mapRdStationPayload(
      rdEnvelope({ mobile_phone: "+55 11 98888-0001", personal_phone: "+55 11 98888-0002", phone: "+55 11 3333-0003", celular: "+55 11 98888-0004" }),
    );
    expect(m.phone).toBe("+5511988880001");
  });

  it("Missing mobile_phone falls back to personal_phone", () => {
    const m = mapRdStationPayload(rdEnvelope({ mobile_phone: null, personal_phone: "+55 11 98888-0002" }));
    expect(m.phone).toBe("+5511988880002");
  });

  it("Missing mobile_phone/personal_phone falls back to conversion Celular", () => {
    const m = mapRdStationPayload(rdEnvelope({ mobile_phone: null, personal_phone: null, celular: "+55 11 98888-0009" }));
    expect(m.phone).toBe("+5511988880009");
  });

  it("RD name/email without any phone returns null phone and valid identity", () => {
    const m = mapRdStationPayload(rdEnvelope({ mobile_phone: null, personal_phone: null, phone: null, celular: null }));
    expect(m.name).toBe("Maria Teste");
    expect(m.email).toBe("maria.teste@example.com");
    expect(m.phone).toBeNull();
    expect(!m.name && !m.phone && !m.email).toBe(false);
  });

  it("RD without identity returns all null for route 400 rejection", () => {
    const m = mapRdStationPayload(rdEnvelope({ name: null, email: null, mobile_phone: null, personal_phone: null, phone: null, celular: null }));
    expect(m.name).toBeNull();
    expect(m.email).toBeNull();
    expect(m.phone).toBeNull();
    expect(!m.name && !m.phone && !m.email).toBe(true);
  });

  it("Name/email fall back to conversion labels when absent at top level", () => {
    const env = rdEnvelope({ name: null, email: null });
    const lead = (env.leads as Record<string, unknown>[])[0]!;
    (lead.last_conversion as { content: Record<string, unknown> }).content.Nome = "Nome Da Conversao";
    (lead.last_conversion as { content: Record<string, unknown> }).content.email_lead = "conv@example.com";
    const m = mapRdStationPayload(env);
    expect(m.name).toBe("Nome Da Conversao");
    expect(m.email).toBe("conv@example.com");
  });

  it("Preserves safe metadata, NOT blobs", () => {
    const m = mapRdStationPayload(rdEnvelope());
    expect(m.custom_fields.rd_lead_id).toBe("9999999999");
    expect(m.custom_fields.rd_lead_stage).toBe("Lead");
    expect(m.custom_fields.rd_conversion_identifier).toBe("jardim-bela-aurora");
    expect(m.custom_fields.rd_event_uuid).toBe("22222222-2222-4222-8222-222222222222");
    expect(m.custom_fields).not.toHaveProperty("traffic_source");
    expect(m.custom_fields).not.toHaveProperty("user_agent");
    expect(m.source_metadata).toEqual({});
  });
});

describe("mapRdStationPayload — externalId idempotency", () => {
  it("Uses event-prefixed rdstation ID when event_uuid exists", () => {
    const m = mapRdStationPayload(rdEnvelope({ eventUuid: "abc1234a-0000-4000-8000-000000000000" }));
    expect(m.externalId).toBe("rdstation:evt:abc1234a-0000-4000-8000-000000000000");
  });

  it("Falls back to lead-prefixed rdstation ID without event_uuid", () => {
    const m = mapRdStationPayload(rdEnvelope({ eventUuid: null, withConversions: false, id: "5035951450" }));
    expect(m.externalId).toBe("rdstation:lead:5035951450");
  });

  it("Repeating the SAME event produces the SAME externalId deterministically", () => {
    const a = mapRdStationPayload(rdEnvelope({ eventUuid: "dedupe00-0000-4000-8000-000000000000" }));
    const b = mapRdStationPayload(rdEnvelope({ eventUuid: "dedupe00-0000-4000-8000-000000000000" }));
    expect(a.externalId).toBe(b.externalId);
    expect(a.externalId).toBe("rdstation:evt:dedupe00-0000-4000-8000-000000000000");
  });

  it("No event_uuid or ID means null externalId and generic nondeduplicated behavior", () => {
    const m = mapRdStationPayload(rdEnvelope({ eventUuid: null, withConversions: false, id: null }));
    expect(m.externalId).toBeNull();
  });
});

describe("Production-observed phone: +55 (32) 9922-8971", () => {
  it("normalizePhoneBR through mapRdStationPayload returns canonical CRM format", () => {
    const m = mapRdStationPayload(rdEnvelope({ mobile_phone: "+55 (32) 9922-8971" }));
    expect(m.phone).toBe("+5532999228971");
  });
});

describe("Compatibility — generic and Respondi paths remain intact", () => {
  it("FLAT still maps generically exactly as before", () => {
    const g = mapInboundPayload(FLAT, {});
    expect(g.name).toBe("Fulano Teste");
    expect(g.email).toBe("fulano@example.com");
    expect(g.phone).toBe("+5511977776666");
  });

  it("Respondi remains Respondi and is NOT RD", () => {
    expect(isRespondiPayload(RESPONDI)).toBe(true);
    expect(isRdStationPayload(RESPONDI)).toBe(false);
  });

  it("RD is NOT Respondi", () => {
    expect(isRespondiPayload(rdEnvelope())).toBe(false);
  });
});

describe("RD Station envelope ad keys", () => {
  function envelopeWithAd(key: string, value: string, where: "lead" | "conversao") {
    const env = rdEnvelope();
    const lead = (env.leads as Array<Record<string, unknown>>)[0]!;
    if (where === "lead") {
      lead[key] = value;
    } else {
      const last = lead.last_conversion as { content: Record<string, unknown> };
      last.content[key] = value;
    }
    return env;
  }

  it.each(["lead", "conversao"] as const)(
    "fbclid from %s becomes attribution, not a card field",
    (whereLocal) => {
      const m = mapRdStationPayload(envelopeWithAd("fbclid", "IwAR1abc", whereLocal));
      expect(m.source_metadata.fbclid).toBe("IwAR1abc");
      expect(m.custom_fields.fbclid).toBeUndefined();

      const assignment = extrairAtribuicaoDoInbound(m.source_metadata);
      expect(assignment?.plataforma).toBe("meta_ads");
      expect(assignment?.sourceId).toBe("IwAR1abc");
    },
  );

  it("CONTROL: envelopes without ad keys invent no attribution", () => {
    const m = mapRdStationPayload(rdEnvelope());
    expect(m.source_metadata).toEqual({});
    expect(extrairAtribuicaoDoInbound(m.source_metadata)).toBeNull();
  });
});
