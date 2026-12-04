import { beforeEach, describe, expect, it, vi } from "vitest";

import { conversaoDeVendaHandler } from "@/lib/conversoes/envio.handler";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { INTERNOS, transporteMeta } from "@/lib/plataformas-de-anuncio/meta/conversions";
import {
  SEM_IDENTIDADE,
  identidadeDaMeta,
} from "@/lib/plataformas-de-anuncio/meta/identidade";
import { PLATAFORMAS, transporteDe } from "@/lib/plataformas-de-anuncio/registry";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const CONTACT = "33333333-3333-3333-3333-333333333333";

interface Tables {
  crm_leads?: unknown;
  contacts?: unknown;
  ad_platform_connections?: unknown;
  ad_conversion_dispatches?: unknown;

  organizations?: unknown;
}


const upserts: { tabela: string; valores: Record<string, unknown> }[] = [];

function fakeAdmin(tables: Tables) {
  return {
    from(table: string) {
      const functionObjectnativecode = {
        select: () => functionObjectnativecode,
        eq: () => functionObjectnativecode,
        neq: () => functionObjectnativecode,
        order: () => functionObjectnativecode,
        limit: () => functionObjectnativecode,
        maybeSingle: async () => ({
          data: (tables as Record<string, unknown>)[table] ?? null,
          error: null,
        }),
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

const leadGain = {
  id: LEAD,
  status: "won",
  value_cents: 250_00,
  currency: "BRL",
  closed_at: new Date().toISOString(),
  contact_id: CONTACT,
};

const contactWithAd = {
  phone_number: "+55 (11) 98888-7777",
  source_metadata: { ad_platform: "meta_ads", ad_source_id: "CLIQUE_ABC" },
};

const connectionActive = {
  dataset_id: "123456789012345",
  access_token_encrypted: "\\xdeadbeef",
  test_event_code: null,
  enabled: true,
};

function event(type: string, payload: Record<string, unknown> = {}): EventRow {
  return {
    id: "evt",
    organization_id: ORG,
    event_type: type,
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload,
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date().toISOString(),
  };
}

beforeEach(() => {
  upserts.length = 0;
  vi.restoreAllMocks();
});

describe("the two closing doors", () => {
  it("escuta lead.won E lead.stage_changed", () => {


    expect(conversaoDeVendaHandler.events).toContain("lead.won");
    expect(conversaoDeVendaHandler.events).toContain("lead.stage_changed");
  });

  it("reports the sale even when the payload does NOT have status (in the case of bulk)", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: contactWithAd,
        ad_platform_connections: connectionActive,
      }) as never,
    );
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    const r = await conversaoDeVendaHandler.handle(event("lead.stage_changed"));

    expect(r.status).toBe("ok");
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(upserts.at(-1)?.valores.status).toBe("sent");
  });

  it("It's cheap when the stage changed and the deal didn't close", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ crm_leads: { ...leadGain, status: "open" } }) as never,
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeVendaHandler.handle(event("lead.stage_changed"));

    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("nao_e_ganho");


    expect(fetchSpy).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
  });
});

describe("the same sale is never counted twice", () => {
  it("does not resend what has already been sent", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        ad_conversion_dispatches: { status: "sent" },
        contacts: contactWithAd,
        ad_platform_connections: connectionActive,
      }) as never,
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("ja_enviada");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("deduplication id is deterministic", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: contactWithAd,
        ad_platform_connections: connectionActive,
      }) as never,
    );
    let bodySent = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      bodySent = String((init as RequestInit).body);
      return new Response('{"events_received":1}', { status: 200 });
    });

    await conversaoDeVendaHandler.handle(event("lead.won"));



    expect(JSON.parse(bodySent).data[0].event_id).toBe(`${LEAD}:Purchase`);
  });
});

describe("what becomes a pending issue visible on the screen", () => {
  it("worthless won sale is not sent — and is recorded", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: { ...leadGain, value_cents: null },
        contacts: contactWithAd,
        ad_platform_connections: connectionActive,
      }) as never,
    );
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    expect(r.detail).toBe("sem_valor");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(upserts.at(-1)?.valores).toMatchObject({ status: "skipped", reason: "sem_valor" });
  });

  it("organic lead does NOT become a line in the ledger", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: { phone_number: "+5511988887777", source_metadata: {} },
      }) as never,
    );

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    expect(r.detail).toBe("sem_atribuicao");
    expect(upserts).toHaveLength(0);
  });

  it("lack of connection becomes pending, not silence", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ crm_leads: leadGain, contacts: contactWithAd }) as never,
    );

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    expect(r.detail).toBe("sem_conexao");
    expect(upserts.at(-1)?.valores).toMatchObject({ status: "skipped", reason: "sem_conexao" });
  });
});

describe("the physics of failure decides the treatment", () => {
  it("5xx becomes a retry, not an error", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: contactWithAd,
        ad_platform_connections: connectionActive,
      }) as never,
    );
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ops", { status: 503 }));

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    expect(r.status).toBe("retry");
    expect(r.retry_at).toBeTruthy();

    expect(upserts.at(-1)?.valores.reason).toBe("nova_tentativa_agendada");
  });

  it("refusal for credential becomes a recorded error, not infinite retry", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: contactWithAd,
        ad_platform_connections: connectionActive,
      }) as never,
    );
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 190, message: "token inválido" } }), {
        status: 400,
      }),
    );

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    expect(r.status).toBe("skipped");
    expect(upserts.at(-1)?.valores).toMatchObject({
      status: "error",
      reason: "recusado_pela_plataforma",
    });
  });

  it("throttle is 4xx and EVEN SO it is transient", () => {


    expect(INTERNOS.classifica4xx(613, "calls").tipo).toBe("transitorio");
    expect(INTERNOS.classifica4xx(190, "token").tipo).toBe("permanente");
  });
});

describe("o transporte", () => {
  it("refuses event older than platform ceiling", async () => {


    const eightDays = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const r = await transporteMeta.enviar(
      { datasetId: "1", accessToken: "t", testEventCode: null },
      {
        organizationId: ORG,
        leadId: LEAD,
        evento: "Purchase",
        eventoId: `${LEAD}:Purchase`,
        ocorridoEm: eightDays,
        cliqueDeOrigem: "CLIQUE",
        telefone: "5511988887777",
        valorCentavos: 100,
        moeda: "BRL",
      },
    );

    expect(r.tipo).toBe("permanente");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Hash the phone and never send the number in clear", async () => {
    let body = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      body = String((init as RequestInit).body);
      return new Response('{"events_received":1}', { status: 200 });
    });

    await transporteMeta.enviar(
      { datasetId: "1", accessToken: "t", testEventCode: null },
      {
        organizationId: ORG,
        leadId: LEAD,
        evento: "Purchase",
        eventoId: "x",
        ocorridoEm: new Date(),
        cliqueDeOrigem: "CLIQUE",
        telefone: "5511988887777",
        valorCentavos: 25_000,
        moeda: "BRL",
      },
    );

    expect(body).not.toContain("5511988887777");
    expect(JSON.parse(body).data[0].user_data.ph[0]).toBe(INTERNOS.hash("5511988887777"));


    expect(JSON.parse(body).data[0].action_source).toBe("business_messaging");


    expect(JSON.parse(body).data[0].event_time).toBeLessThan(1e11);
    expect(JSON.parse(body).data[0].custom_data.value).toBe(250);
  });
});

describe("the platform matrix is exhaustive", () => {
  it("every vocabulary platform has a line in the registry", () => {

    for (const p of PLATAFORMAS) expect(transporteDe(p)).not.toBeUndefined();
  });

  it("google_ads HAS been transported since migration 0307 — the absence was from gclid, not Google", async () => {
    expect(transporteDe("google_ads")).not.toBeNull();

    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: {
          phone_number: "+5511988887777",
          source_metadata: { ad_platform: "google_ads", ad_source_id: "GCLID_X" },
        },
      }) as never,
    );

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));



    expect(r.detail).toBe("sem_conexao");
    expect(upserts.at(-1)?.valores).toMatchObject({ reason: "sem_conexao" });
  });
});

describe("confirmation and recovery", () => {
  it("test event does not prevent subsequent shipping of the actual sale", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        crm_leads: leadGain,
        contacts: contactWithAd,
        ad_platform_connections: { ...connectionActive, test_event_code: "TEST" },
      }) as never,
    );
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response('{"events_received":1}', { status: 200 }),
    );
    expect((await conversaoDeVendaHandler.handle(event("lead.won"))).status).toBe("skipped");
    expect(upserts.at(-1)?.valores).toMatchObject({ status: "skipped", reason: "evento_de_teste" });
  });
  it("listens for reprocessing without issuing another lead.won", () => {
    expect(conversaoDeVendaHandler.events).toContain("ad_conversion.retry_requested");
  });
  it("failure to read the record does not authorize sending", async () => {
    const base = fakeAdmin({
      crm_leads: leadGain,
      contacts: contactWithAd,
      ad_platform_connections: connectionActive,
    });
    const from = base.from.bind(base);
    base.from = (table) => {
      const query = from(table);
      if (table === "ad_conversion_dispatches")
        query.maybeSingle = async () => ({ data: null, error: { message: "offline" } }) as never;
      return query;
    };
    vi.mocked(createAdminClient).mockReturnValue(base as never);
    const fetch = vi.spyOn(globalThis, "fetch");
    expect((await conversaoDeVendaHandler.handle(event("lead.won"))).status).toBe("retry");
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["won", "open"])(
    "protocol pending query even with business %s and origin changed",
    async (status) => {
      const transport = transporteDe("google_ads")!;
      const queryLocal = vi.spyOn(transport, "consultar").mockResolvedValue({ tipo: "ok" });
      const send = vi.spyOn(transport, "enviar");
      vi.mocked(createAdminClient).mockReturnValue(
        fakeAdmin({
          crm_leads: { ...leadGain, status, value_cents: null },
          contacts: {
            ...contactWithAd,
            source_metadata: { ad_platform: "meta_ads", ad_source_id: "outro-clique" },
          },
          ad_platform_connections: {
            ...connectionActive,
            google_api: "data_manager",
            google_refresh_token_encrypted: "encrypted",
            google_customer_id: "1234567890",
            google_conversion_action_id: "42",
          },
          ad_conversion_dispatches: {
            status: "skipped",
            platform: "google_ads",
            value_cents: 12000,
            currency: "BRL",
            remote_request_id: "protocolo",
            remote_requested_at: new Date().toISOString(),
          },
        }) as never,
      );
      expect(
        (await conversaoDeVendaHandler.handle(event("ad_conversion.retry_requested"))).status,
      ).toBe("ok");
      expect(queryLocal).toHaveBeenCalledWith(expect.anything(), "protocolo");
      expect(send).not.toHaveBeenCalled();
      expect(upserts.at(-1)?.valores).toMatchObject({
        status: "sent",
        platform: "google_ads",
        value_cents: 12000,
        currency: "BRL",
      });
    },
  );
});

describe("the identity that the Meta requires in business_messaging (#2098)", () => {
  interface EventOfGoal {
    user_data: Record<string, unknown>;
    action_source?: string;
  }


  async function saleSent(tables: Tables): Promise<EventOfGoal> {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin(tables) as never);
    let body = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      body = String((init as RequestInit).body);
      return new Response('{"events_received":1}', { status: 200 });
    });
    const r = await conversaoDeVendaHandler.handle(event("lead.won"));
    expect(r.status).toBe("ok");
    return JSON.parse(body).data[0] as EventOfGoal;
  }

  const base: Tables = {
    crm_leads: leadGain,
    contacts: contactWithAd,
    ad_platform_connections: connectionActive,
  };

  it("with the Page saved, Purchase exits with user_data.page_id", async () => {
    const ev = await saleSent({
      ...base,
      organizations: { settings: { conversions: { meta_page_id: "123456789012345" } } },
    });


    expect(ev.user_data.page_id).toBe("123456789012345");
    expect(ev.user_data.ctwa_clid).toBe("CLIQUE_ABC");
    expect(ev.action_source).toBe("business_messaging");
  });

  it("without a Page, the WhatsApp Business account takes its place", async () => {
    const ev = await saleSent({
      ...base,
      organizations: {
        settings: { conversions: { meta_whatsapp_business_account_id: "104987654321098" } },
      },
    });

    expect(ev.user_data.whatsapp_business_account_id).toBe("104987654321098");


    expect(ev.user_data.page_id).toBeUndefined();
  });

  it("with nothing recorded, NOTHING is invented and the Meta's refusal is declared", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin(base) as never);
    let body = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      body = String((init as RequestInit).body);
      return new Response(
        JSON.stringify({
          error: {
            code: 100,
            error_subcode: 2804116,
            message: "Invalid parameter",
            error_user_title: "Falta a identificação da Página ou da conta do WhatsApp Business",
            error_user_msg:
              "Seu evento Purchase com a fonte da ação business_messaging do canal whatsapp não tem page_id nem whatsapp_business_account_id.",
          },
        }),
        { status: 400 },
      );
    });

    const r = await conversaoDeVendaHandler.handle(event("lead.won"));

    const ev = JSON.parse(body).data[0] as EventOfGoal;


    expect(ev.user_data.ctwa_clid).toBe("CLIQUE_ABC");
    expect(ev.user_data.page_id).toBeUndefined();
    expect(ev.user_data.whatsapp_business_account_id).toBeUndefined();

    expect(r.status).toBe("skipped");
    expect(upserts.at(-1)?.valores).toMatchObject({
      status: "error",
      reason: "recusado_pela_plataforma",
    });
    expect(String(upserts.at(-1)?.valores.detail)).toContain(
      "Falta a identificação da Página ou da conta do WhatsApp Business",
    );
  });

  it("crooked id does not become a credential: anything that is not digits returns null", () => {


    expect(
      identidadeDaMeta({
        conversions: { meta_page_id: "12ab", meta_whatsapp_business_account_id: " 104987654321098 " },
      }),
    ).toEqual({ pageId: null, whatsappBusinessAccountId: "104987654321098" });
    expect(identidadeDaMeta(null)).toEqual(SEM_IDENTIDADE);
    expect(identidadeDaMeta({})).toEqual(SEM_IDENTIDADE);
    expect(identidadeDaMeta({ conversions: { report_via_channel: true } })).toEqual(SEM_IDENTIDADE);
  });
});
