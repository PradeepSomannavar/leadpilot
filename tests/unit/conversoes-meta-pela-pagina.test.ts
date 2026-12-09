import { beforeEach, describe, expect, it, vi } from "vitest";

import { channelReportingConversion } from "@/lib/channels/conversao-pelo-canal";
import { saleConversionHandler } from "@/lib/conversions/envio.handler";
import { readAttribution } from "@/lib/conversions/leitura-da-atribuicao";
import { readConversationValue } from "@/lib/conversions/valor-da-conversa";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { INTERNALS, metaTransport } from "@/lib/plataformas-de-anuncio/meta/conversions";
import type { OfflineConversion } from "@/lib/plataformas-de-anuncio/types";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/conversions/valor-da-conversa", () => ({ readConversationValue: vi.fn() }));
vi.mock("@/lib/channels/conversao-pelo-canal", () => ({ channelReportingConversion: vi.fn() }));

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const CONTACT = "33333333-3333-3333-3333-333333333333";

const upserts: { tabela: string; valores: Record<string, unknown> }[] = [];

function fakeAdmin(tables: Record<string, unknown>) {
  return {
    from(table: string) {
      const functionObjectnativecode = {
        select: () => functionObjectnativecode,
        eq: () => functionObjectnativecode,
        neq: () => functionObjectnativecode,
        order: () => functionObjectnativecode,
        limit: () => functionObjectnativecode,
        maybeSingle: async () => ({ data: tables[table] ?? null, error: null }),
        upsert: async (values: Record<string, unknown>) => {
          upserts.push({ tabela: table, valores: values });
          return { error: null };
        },
      };
      return functionObjectnativecode;
    },
    rpc: async () => ({ data: "token-decifrado", error: null }),
  };
}

const contactOfPage = (utm_source: string) => ({
  phone_number: "+55 (11) 98888-7777",
  source_metadata: { ad_platform: "site", ad_source_id: null, origem: "site", utm_source },
});

const leadGainWithoutValue = {
  id: LEAD,
  status: "won",
  value_cents: null,
  currency: "BRL",
  closed_at: new Date().toISOString(),
  contact_id: CONTACT,
};

const connectionActive = {
  dataset_id: "123456789012345",
  access_token_encrypted: "\\xdeadbeef",
  test_event_code: null,
  enabled: true,
};

function event(type: string): EventRow {
  return {
    id: "evt",
    organization_id: ORG,
    event_type: type,
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date().toISOString(),
  };
}

interface EventSent {
  action_source: string;
  messaging_channel?: string;
  user_data: { ctwa_clid?: string; ph?: string[]; fbc?: string; fbp?: string };
  custom_data: { value: number; currency: string; contentName?: string; content_name?: string };
}

function bodySent(spy: ReturnType<typeof vi.spyOn>): EventSent {
  const init = spy.mock.calls[0]?.[1] as RequestInit;
  return (JSON.parse(String(init.body)) as { data: EventSent[] }).data[0]!;
}

beforeEach(() => {
  upserts.length = 0;
  vi.restoreAllMocks();
  vi.mocked(readConversationValue).mockReset();
  vi.mocked(channelReportingConversion).mockReset();
  vi.mocked(channelReportingConversion).mockResolvedValue(null);
});

describe("whoever came from the page with Meta's UTM counts as an ad", () => {
  it.each(["meta", "facebook", "fb", "instagram", "ig", " Meta "])(
    "utm_source=%s becomes the Goal assignment, identified by the phone",
    async (utm) => {
      const r = await readAttribution(
        fakeAdmin({ contacts: contactOfPage(utm) }) as never,
        ORG,
        CONTACT,
      );
      expect(r).toEqual({
        temAtribuicao: true,
        atribuicao: { plataforma: "meta_ads", cliqueDeOrigem: "", telefone: "5511988887777" },
      });
    },
  );

  it.each(["google", "facebook_organico", "newsletter", ""])(
    "utm_source=%s DOES NOT go to the Goal — organic sales are left out",
    async (utm) => {
      const r = await readAttribution(
        fakeAdmin({ contacts: contactOfPage(utm) }) as never,
        ORG,
        CONTACT,
      );
      expect(r).toEqual({ temAtribuicao: false, motivo: "sem_atribuicao" });
    },
  );
});

describe("click-free shipping", () => {
  const conversion = (extra: Partial<OfflineConversion> = {}): OfflineConversion => ({
    organizationId: ORG,
    leadId: LEAD,
    evento: "Purchase",
    eventoId: `${LEAD}:Purchase`,
    ocorridoEm: new Date(),
    cliqueDeOrigem: "",
    telefone: "5511988887777",
    valorCentavos: 497_90,
    moeda: "BRL",
    ...extra,
  });
  const credential = { datasetId: "123", accessToken: "tok", testEventCode: null };

  it("comes out as system_generated, without ctwa_clid, with hashed phone number and without product name", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    const r = await metaTransport.enviar(credential, conversion());

    expect(r.tipo).toBe("ok");
    const ev = bodySent(spy);
    expect(ev.action_source).toBe("system_generated");
    expect(ev.messaging_channel).toBeUndefined();
    expect(ev.user_data.ctwa_clid).toBeUndefined();
    expect(ev.user_data.ph).toEqual([INTERNALS.hash("5511988887777")]);
    expect(ev.custom_data).toEqual({ value: 497.9, currency: "BRL" });
  });

  it("with click, continue business_messaging (the usual path does not change)", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    await metaTransport.enviar(credential, conversion({ cliqueDeOrigem: "CLIQUE" }));

    const ev = bodySent(spy);
    expect(ev.action_source).toBe("business_messaging");
    expect(ev.messaging_channel).toBe("whatsapp");
    expect(ev.user_data.ctwa_clid).toBe("CLIQUE");
    expect(ev.custom_data.content_name).toBeUndefined();
  });

  it("without clicking and without a telephone, it is a permanent refusal, without talking to the network", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const r = await metaTransport.enviar(credential, conversion({ telefone: null }));
    expect(r.tipo).toBe("permanente");
    expect(spy).not.toHaveBeenCalled();
  });

  it("with `fbc`/`fbp` and WITHOUT telephone the sending goes through and takes both identifiers", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    const r = await metaTransport.enviar(
      credential,
      conversion({
        telefone: null,
        identidadeDoNavegador: { fbc: "fb.1.1750000000000.IwAR1abc", fbp: "fb.1.1750000000000.7788" },
      }),
    );

    expect(r.tipo).toBe("ok");
    const ev = bodySent(spy);
    expect(ev.action_source).toBe("system_generated");
    expect(ev.user_data.fbc).toBe("fb.1.1750000000000.IwAR1abc");
    expect(ev.user_data.fbp).toBe("fb.1.1750000000000.7788");
    expect(ev.user_data.ph).toBeUndefined();
    expect(ev.user_data.ctwa_clid).toBeUndefined();
  });

  it("CONTROL: without click, without `fbc` and without telephone still refused, with the usual message", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const r = await metaTransport.enviar(
      credential,
      conversion({ telefone: null, identidadeDoNavegador: { fbc: null, fbp: null } }),
    );
    expect(r).toEqual({
      tipo: "permanente",
      detalhe: "Without the ad click and without a phone on the contact, Meta has no way to recognize the customer.",
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("the sale is worthless, from end to end in the handler", () => {
  it("uses the value read from the conversation, sends it without the product and records it in the History with the excerpt and the product", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGainWithoutValue,
        contacts: contactOfPage("meta"),
        ad_platform_connections: connectionActive,
      }) as never,
    );
    vi.mocked(readConversationValue).mockResolvedValue({
      ok: true,
      valorCentavos: 497_00,
      moeda: "BRL",
      produto: "Mentoria",
      trecho: "fechado, 497 no pix",
    });
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    const r = await saleConversionHandler.handle(event("lead.won"));

    expect(r.status).toBe("ok");
    expect(bodySent(spy).custom_data).toEqual({ value: 497, currency: "BRL" });
    const row = upserts.at(-1)?.valores;
    expect(row?.status).toBe("sent");
    expect(row?.platform).toBe("meta_ads");
    expect(row?.value_cents).toBe(497_00);
    expect(String(row?.detail)).toContain("fechado, 497 no pix");
    expect(String(row?.detail)).toContain("Mentoria");
  });

  it("with no value in the conversation: VISIBLE worthless pending issue, with the reason, and nothing comes out", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGainWithoutValue,
        contacts: contactOfPage("meta"),
        ad_platform_connections: connectionActive,
      }) as never,
    );
    vi.mocked(readConversationValue).mockResolvedValue({
      ok: false,
      motivo: "The AI didn't find the sale amount stated in the conversation.",
    });
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await saleConversionHandler.handle(event("lead.won"));

    expect(r.detail).toBe("sem_valor");
    expect(spy).not.toHaveBeenCalled();
    const row = upserts.at(-1)?.valores;
    expect(row?.status).toBe("skipped");
    expect(row?.reason).toBe("sem_valor");
    expect(row?.detail).toBe("The AI didn't find the sale amount stated in the conversation.");
  });

  it("value filled in the deal expires: the conversation is not even read", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: { ...leadGainWithoutValue, value_cents: 250_00 },
        contacts: contactOfPage("meta"),
        ad_platform_connections: connectionActive,
      }) as never,
    );
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    await saleConversionHandler.handle(event("lead.won"));

    expect(readConversationValue).not.toHaveBeenCalled();
    expect(bodySent(spy).custom_data.value).toBe(250);
  });

  it("organic sales continue out: no conversation reading, no shipping, no line", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGainWithoutValue,
        contacts: contactOfPage("google"),
        ad_platform_connections: connectionActive,
      }) as never,
    );
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await saleConversionHandler.handle(event("lead.won"));

    expect(r.detail).toBe("sem_atribuicao");
    expect(readConversationValue).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
  });
});

describe("the conversation is only read when the sale has somewhere to go", () => {
  const keyChannelEnabled = { settings: { conversions: { report_via_channel: true } } };
  const contactClick = {
    phone_number: "+5511988887777",
    source_metadata: { ad_platform: "meta_ads", ad_source_id: "CLIQUE" },
  };

  it.each([
    ["sem conexão com a Meta e a chave do canal desligada (o padrão)", contactOfPage("meta"), {}],
    [
      "conexão com a Meta desligada",
      contactOfPage("meta"),
      { ad_platform_connections: { ...connectionActive, enabled: false } },
    ],
    [
      "sem conexão, chave do canal ligada, mas nenhum canal que reporte",
      contactOfPage("meta"),
      { organizations: keyChannelEnabled },
    ],
    ["clique-para-WhatsApp sem conexão com a Meta", contactClick, {}],
  ])("%s: the AI does not read the conversation and the sale is worthless", async (caseValue, contact, extra) => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ crm_leads: leadGainWithoutValue, contacts: contact, ...extra }) as never,
    );
    vi.mocked(readConversationValue).mockResolvedValue({ ok: false, motivo: "não deveria ser lido" });
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await saleConversionHandler.handle(event("lead.won"));

    expect(readConversationValue).not.toHaveBeenCalled();
    expect(r.detail).toBe("sem_valor");
    expect(spy).not.toHaveBeenCalled();
    expect(upserts.at(-1)?.valores.reason).toBe("sem_valor");
  });

  it("no connection, channel key on and reporting channel: reads the conversation and sends it via the channel", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGainWithoutValue,
        contacts: contactOfPage("meta"),
        organizations: keyChannelEnabled,
      }) as never,
    );
    const report = vi.fn().mockResolvedValue({ outcome: "ok", detail: "via canal" });
    vi.mocked(channelReportingConversion).mockResolvedValue({ reportar: report });
    vi.mocked(readConversationValue).mockResolvedValue({
      ok: true,
      valorCentavos: 497_00,
      moeda: "BRL",
      produto: "Mentoria",
      trecho: "fechado, 497 no pix",
    });

    const r = await saleConversionHandler.handle(event("lead.won"));

    expect(r.status).toBe("ok");
    expect(readConversationValue).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ valueCents: 497_00, currency: "BRL" }),
    );
    expect(upserts.at(-1)?.valores.status).toBe("sent");
  });
});
