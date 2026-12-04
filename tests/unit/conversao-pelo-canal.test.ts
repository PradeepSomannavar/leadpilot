import { beforeEach, describe, expect, it, vi } from "vitest";

import { conversaoDeVendaHandler } from "@/lib/conversoes/envio.handler";
import { conversaoDeEtapaMetaHandler } from "@/lib/conversoes/etapa-meta.handler";
import { vendaPeloCanalLigada } from "@/lib/conversoes/venda-pelo-canal";
import { MOTIVO_LEGIVEL } from "@/lib/conversoes/estado-da-conexao";
import { EVENTOS_DE_ETAPA_NO_CANAL, rotuloDoEventoDaMeta } from "@/lib/conversoes/regras-meta";
import { zernioReportConversion } from "@/lib/channels/zernio/conversoes";
import { resolveZernioCreds } from "@/lib/channels/zernio/credentials";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveZernioCreds: vi.fn(),
}));

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const CONTACT = "33333333-3333-3333-3333-333333333333";
const CREDS = { accountId: "ACC", apiKey: "k", baseUrl: "https://z.test/api", source: "session" as const };

const SALE = {
  organizationId: ORG,
  sessionRef: "ACC",
  providerConversationId: "CONV1",
  phone: "5511988880000",
  event: "Purchase" as const,
  eventId: `${LEAD}:Purchase`,
  occurredAt: new Date("2026-09-23T12:00:00Z"),
  valueCents: 150_000,
  currency: "BRL",
};

const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(resolveZernioCreds).mockResolvedValue(CREDS);
});

describe("sending via the channel (the adapter)", () => {
  it("send the sale in UNITS, with conversation, telephone and deduplication ID", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      answer({ eventsReceived: 1, eventsFailed: 0, traceId: "T1" }),
    );

    const r = await zernioReportConversion(SALE);

    expect(r).toEqual({ outcome: "ok", detail: "via canal (trace T1)" });
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://z.test/api/v1/whatsapp/conversions");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer k");
    expect(JSON.parse(init?.body as string)).toEqual({
      accountId: "ACC",
      eventName: "Purchase",
      eventId: `${LEAD}:Purchase`,
      eventTime: Math.floor(SALE.occurredAt.getTime() / 1000),
      value: 1_500,
      currency: "BRL",
      conversationId: "CONV1",
      phoneE164: "5511988880000",
    });
  });

  it("200 with eventsFailed is REFUSE, not success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      answer({ eventsReceived: 0, eventsFailed: 1, failures: [{ message: "no ctwa_clid" }], traceId: "T2" }),
    );
    expect(await zernioReportConversion(SALE)).toEqual({
      outcome: "rejected",
      detail: "no ctwa_clid (trace T2)",
    });
  });

  it("429 and 5xx wait; Retry-After sends", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer({}, 429, { "retry-after": "30" }));
    expect(await zernioReportConversion(SALE)).toMatchObject({ outcome: "retry", retryInMs: 30_000 });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer({}, 503));
    expect(await zernioReportConversion(SALE)).toMatchObject({ outcome: "retry" });
  });

  it("standby network outage; 4xx needs people", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await zernioReportConversion(SALE)).toMatchObject({ outcome: "retry" });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      answer({ code: "INVALID", error: "currency" }, 422),
    );
    expect(await zernioReportConversion(SALE)).toEqual({
      outcome: "rejected",
      detail: "zernio_422 INVALID: currency",
    });
  });

  it("step event with no value exits without `value` and without `currency` — zero would be a lie", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer({ eventsReceived: 1, eventsFailed: 0 }));
    await zernioReportConversion({ ...SALE, event: "InitiateCheckout", valueCents: null });
    const body = JSON.parse(f.mock.calls[0]![1]?.body as string);
    expect(body.eventName).toBe("InitiateCheckout");
    expect(body).not.toHaveProperty("value");
    expect(body).not.toHaveProperty("currency");
  });

  it("no known conversation, just send the phone number", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer({ eventsReceived: 1, eventsFailed: 0 }));
    await zernioReportConversion({ ...SALE, providerConversationId: null });
    const body = JSON.parse(f.mock.calls[0]![1]?.body as string);
    expect(body).not.toHaveProperty("conversationId");
    expect(body.phoneE164).toBe("5511988880000");
  });

  it("Without credentials, do not call the network", async () => {
    vi.mocked(resolveZernioCreds).mockResolvedValue(null);
    const f = vi.spyOn(globalThis, "fetch");
    expect(await zernioReportConversion(SALE)).toEqual({ outcome: "rejected", detail: "zernio_not_configured" });
    expect(f).not.toHaveBeenCalled();
  });
});



const recorded: Record<string, unknown>[] = [];

type ConnectionDirect = "ausente" | "ligada" | "desligada";

const tablesRead: string[] = [];

function fakeAdmin(t: {
  sessao: unknown;
  conexao?: ConnectionDirect;
  conversasIlegiveis?: boolean;

  vendaPeloCanal?: boolean;

  extras?: Record<string, unknown>;
}) {
  const connection = t.conexao ?? "ausente";


  const state: Record<string, unknown> = { ...t.extras };
  return {
    from(table: string) {
      tablesRead.push(table);
      const rows: Record<string, unknown> = {
        crm_leads: {
          id: LEAD,
          status: "won",
          value_cents: 150_000,
          currency: "BRL",
          closed_at: new Date(Date.now() - 60_000).toISOString(),
          contact_id: CONTACT,
        },
        contacts: {
          phone_number: "+55 11 98888-0000",
          source_metadata: { ad_platform: "meta_ads", ad_source_id: "CTWA_X" },
        },
        channel_sessions: t.sessao,
        organizations: { settings: { conversions: { report_via_channel: t.vendaPeloCanal ?? true } } },
        ad_platform_connections:
          connection === "ausente"
            ? null
            : {
                dataset_id: "1",
                access_token_encrypted: "\\xde",
                test_event_code: null,
                enabled: connection === "ligada",
              },
        ...state,
      };
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({ data: rows[table] ?? null, error: null }),
        upsert: async (v: Record<string, unknown>) => {
          recorded.push(v);
          if (table === "ad_conversion_dispatches")
            state.ad_conversion_dispatches = {
              ...(state.ad_conversion_dispatches as Record<string, unknown> | undefined),
              ...v,
            };
          return { error: null };
        },

        then: (ok: (r: unknown) => unknown) =>
          ok(
            table === "conversations" && t.conversasIlegiveis
              ? { data: null, error: { message: "timeout" } }
              : {
                  data:
                    table === "conversations"
                      ? [{ channel_session_id: "S1", provider_conversation_id: "CONV1" }]
                      : [],
                  error: null,
                },
          ),
      };
      return q;
    },
    rpc: async () => ({ data: "token", error: null }),
  };
}

const event: EventRow = {
  id: "evt",
  organization_id: ORG,
  event_type: "lead.won",
  entity_kind: "crm_lead",
  entity_id: LEAD,
  payload: {},
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date().toISOString(),
};

const CHANNEL_WITH_BRIDGE = { provider: "zernio", zernio_account_id: "ACC" };

describe("the handler chooses ONE path", () => {
  beforeEach(() => {
    recorded.length = 0;
    tablesRead.length = 0;
  });

  it("with the switch OFF (the default), nothing goes out to the provider and not even conversations are read", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, vendaPeloCanal: false }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeVendaHandler.handle(event);

    expect(r).toMatchObject({ status: "skipped", detail: "sem_conexao" });
    expect(f).not.toHaveBeenCalled();
    expect(tablesRead).toContain("organizations");
    expect(tablesRead).not.toContain("conversations");
    expect(tablesRead).not.toContain("channel_sessions");
    expect(recorded.at(-1)).toMatchObject({ status: "skipped", reason: "sem_conexao" });
  });

  it("organization without the recorded key counts as disconnected", async () => {
    expect(vendaPeloCanalLigada({})).toBe(false);
    expect(vendaPeloCanalLigada(null)).toBe(false);
    expect(vendaPeloCanalLigada({ conversions: { report_via_channel: "true" } })).toBe(false);
    expect(vendaPeloCanalLigada({ conversions: { report_via_channel: true } })).toBe(true);
  });

  it("key ON, without direct connection and conversation on a channel with the capacity: goes through the channel", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, vendaPeloCanal: true }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer({ eventsReceived: 1, eventsFailed: 0 }));

    const r = await conversaoDeVendaHandler.handle(event);

    expect(r.status).toBe("ok");
    expect(f).toHaveBeenCalledOnce();
    expect(String(f.mock.calls[0]![0])).toContain("/v1/whatsapp/conversions");
    expect(JSON.parse(f.mock.calls[0]![1]?.body as string)).toMatchObject({
      eventName: "Purchase",
      eventId: `${LEAD}:Purchase`,
      value: 1_500,
      currency: "BRL",
      conversationId: "CONV1",
      phoneE164: "5511988880000",
    });
    expect(recorded.at(-1)).toMatchObject({ status: "sent", platform: "meta_ads", event_name: "Purchase" });
  });

  it("with the direct connection turned on, the sale goes through it — ONCE, and the channel is not called", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, conexao: "ligada" }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer({ events_received: 1 }));

    const r = await conversaoDeVendaHandler.handle(event);

    expect(r.status).toBe("ok");
    expect(f).toHaveBeenCalledOnce();
    expect(String(f.mock.calls[0]![0])).toContain("graph.facebook.com");
    expect(String(f.mock.calls[0]![0])).not.toContain("/v1/whatsapp/conversions");
  });

  it("with the direct connection OFF, the channel does not go over: the usual pending issue", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, conexao: "desligada" }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeVendaHandler.handle(event);

    expect(r).toMatchObject({ status: "skipped", detail: "conexao_desabilitada" });
    expect(f).not.toHaveBeenCalled();
  });

  it("channel without the capacity, or without an active session: the usual `sem_conexao` pending", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: { provider: "waha", waha_session_name: "default" } }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch");

    expect(await conversaoDeVendaHandler.handle(event)).toMatchObject({
      status: "skipped",
      detail: "sem_conexao",
    });



    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: { provider: "zernio_social", zernio_account_id: "ACC" } }) as never,
    );
    expect(await conversaoDeVendaHandler.handle(event)).toMatchObject({
      status: "skipped",
      detail: "sem_conexao",
    });

    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ sessao: null }) as never);
    expect(await conversaoDeVendaHandler.handle(event)).toMatchObject({
      status: "skipped",
      detail: "sem_conexao",
    });
    expect(f).not.toHaveBeenCalled();
    expect(recorded.at(-1)).toMatchObject({ status: "skipped", reason: "sem_conexao" });
  });

  it("reading of conversations failed: wait and try again, without recording pending issues", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, conversasIlegiveis: true }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeVendaHandler.handle(event);

    expect(r.status).toBe("retry");
    expect(r.detail).toContain("reading the channel failed:");
    expect(f).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
  });

  it("the channel refused: the screen shows the refusal, with the reason that the channel read", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE }) as never);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      answer({ eventsReceived: 0, eventsFailed: 1, failures: [{ message: "no dataset" }] }),
    );

    const r = await conversaoDeVendaHandler.handle(event);

    expect(r).toMatchObject({ status: "skipped", detail: "recusado_pela_plataforma" });
    expect(recorded.at(-1)).toMatchObject({
      status: "error",
      reason: "recusado_pela_plataforma",
      detail: "no dataset",
    });
  });
});



const STAGE = "44444444-4444-4444-8444-444444444444";
const KEY_OF_STAGE = `MetaEtapa:${STAGE}`;
const ENTERED_IN_STAGE = new Date(Date.now() - 60 * 60 * 1000).toISOString();

const ruleOfStage = (goalEvent = "InitiateCheckout") => ({
  meta_ads_conversion_rules: {
    id: "r1",
    stage_id: STAGE,
    event_name: KEY_OF_STAGE,
    meta_event: goalEvent,
    enabled: true,
    configured_at: "2026-10-01T00:00:00Z",
  },
  crm_stages: { id: STAGE },
});

const enteredInStage: EventRow = {
  ...event,
  event_type: "lead.stage_changed",
  payload: { to_stage_id: STAGE },
  created_at: ENTERED_IN_STAGE,
};

describe("the Meta ETAPA event also comes out on the channel", () => {
  beforeEach(() => {
    recorded.length = 0;
    tablesRead.length = 0;
  });

  it("without direct connection and with the key on: exits through the channel with the default name, the step instant and with no value", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, extras: ruleOfStage() }) as never,
    );
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(answer({ eventsReceived: 1, eventsFailed: 0 }));

    const r = await conversaoDeEtapaMetaHandler.handle(enteredInStage);

    expect(r.status).toBe("ok");
    expect(f).toHaveBeenCalledOnce();
    expect(String(f.mock.calls[0]![0])).toContain("/v1/whatsapp/conversions");
    const body = JSON.parse(f.mock.calls[0]![1]?.body as string);
    expect(body).toMatchObject({
      eventName: "InitiateCheckout",
      eventId: `${LEAD}:${KEY_OF_STAGE}`,
      eventTime: Math.floor(Date.parse(ENTERED_IN_STAGE) / 1000),
      conversationId: "CONV1",
      phoneE164: "5511988880000",
    });

    expect(body).not.toHaveProperty("value");
    expect(body).not.toHaveProperty("currency");
    expect(recorded.at(-1)).toMatchObject({
      status: "sent",
      platform: "meta_ads",
      event_name: KEY_OF_STAGE,
      meta_event_name: "InitiateCheckout",
      value_cents: null,
    });
  });

  it("with the key OFF, the step remains pending as usual and nothing comes out", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, vendaPeloCanal: false, extras: ruleOfStage() }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(enteredInStage);

    expect(r).toMatchObject({ status: "skipped", detail: "sem_conexao" });
    expect(f).not.toHaveBeenCalled();
    expect(tablesRead).not.toContain("conversations");
  });

  it("with the direct connection turned on, the step follows through it — and the channel is not called", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, conexao: "ligada", extras: ruleOfStage() }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer({ events_received: 1 }));

    const r = await conversaoDeEtapaMetaHandler.handle(enteredInStage);

    expect(r.status).toBe("ok");
    expect(f).toHaveBeenCalledOnce();
    expect(String(f.mock.calls[0]![0])).toContain("graph.facebook.com");
    expect(String(f.mock.calls[0]![0])).not.toContain("/v1/whatsapp/conversions");
  });

  it("the reprocessing of a step stopped at `sem_conexao` goes through the channel with the PORTRAIT, not with the rule as of now", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        sessao: CHANNEL_WITH_BRIDGE,
        extras: {
          ...ruleOfStage("AddToCart"),
          ad_conversion_dispatches: {
            status: "skipped",
            platform: "meta_ads",
            value_cents: null,
            currency: "BRL",
            remote_request_id: null,
            event_occurred_at: ENTERED_IN_STAGE,
            meta_event_name: "InitiateCheckout",
          },
        },
      }) as never,
    );
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(answer({ eventsReceived: 1, eventsFailed: 0 }));

    const r = await conversaoDeEtapaMetaHandler.handle({
      ...event,
      event_type: "ad_conversion.retry_requested",
      payload: { event_name: KEY_OF_STAGE },
    });

    expect(r.status).toBe("ok");
    expect(JSON.parse(f.mock.calls[0]![1]?.body as string)).toMatchObject({
      eventName: "InitiateCheckout",
      eventTime: Math.floor(Date.parse(ENTERED_IN_STAGE) / 1000),
    });
  });

  it.each(["QualifiedLead", "ViewContent"] as const)(
    "⭐ %s leaves the channel with the default name, the step instant and no value",
    async (eventGoal) => {
      vi.mocked(createAdminClient).mockReturnValue(
        fakeAdmin({ sessao: CHANNEL_WITH_BRIDGE, extras: ruleOfStage(eventGoal) }) as never,
      );
      const f = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(answer({ eventsReceived: 1, eventsFailed: 0 }));

      const r = await conversaoDeEtapaMetaHandler.handle(enteredInStage);

      expect(r.status).toBe("ok");
      expect(f).toHaveBeenCalledOnce();
      expect(String(f.mock.calls[0]![0])).toContain("/v1/whatsapp/conversions");
      const body = JSON.parse(f.mock.calls[0]![1]?.body as string);
      expect(body).toMatchObject({
        eventName: eventGoal,
        eventId: `${LEAD}:${KEY_OF_STAGE}`,
        eventTime: Math.floor(Date.parse(ENTERED_IN_STAGE) / 1000),
      });
      expect(body).not.toHaveProperty("value");
      expect(recorded.at(-1)).toMatchObject({ status: "sent", meta_event_name: eventGoal });
    },
  );

  it("a name that the channel does not know (recorded portrait): pending issue named, without calling the network", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      fakeAdmin({
        sessao: CHANNEL_WITH_BRIDGE,
        extras: {
          ...ruleOfStage("QualifiedLead"),
          ad_conversion_dispatches: {
            status: "skipped",
            platform: "meta_ads",
            value_cents: null,
            currency: "BRL",
            remote_request_id: null,
            event_occurred_at: ENTERED_IN_STAGE,
            meta_event_name: "OrderCreated",
          },
        },
      }) as never,
    );
    const f = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle({
      ...event,
      event_type: "ad_conversion.retry_requested",
      payload: { event_name: KEY_OF_STAGE },
    });

    expect(r).toMatchObject({ status: "skipped", detail: "evento_fora_do_canal" });
    expect(recorded.at(-1)).toMatchObject({
      status: "skipped",
      reason: "evento_fora_do_canal",
      detail: expect.stringContaining("OrderCreated"),
    });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("the text of `evento_fora_do_canal` comes out of the same list that the send uses", () => {
  it("names each event that the channel passes through the screen label, and does not offer purchase", () => {
    const text = MOTIVO_LEGIVEL.evento_fora_do_canal;
    for (const e of EVENTOS_DE_ETAPA_NO_CANAL) expect(text).toContain(rotuloDoEventoDaMeta(e));
    expect(text).not.toContain("Purchase");
  });
});
