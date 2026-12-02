import { beforeEach, describe, expect, it, vi } from "vitest";

import { conversaoDeVendaHandler } from "@/lib/conversoes/envio.handler";
import { conversaoDeEtapaMetaHandler } from "@/lib/conversoes/etapa-meta.handler";
import { conversaoDeQualificacaoHandler } from "@/lib/conversoes/qualificacao.handler";
import { eventoRecomendadoParaMeta } from "@/lib/conversoes/regras-meta";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { transporteMeta } from "@/lib/plataformas-de-anuncio/meta/conversions";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const CONTACT = "33333333-3333-3333-3333-333333333333";
const BUDGET = "44444444-4444-4444-8444-444444444444";
const KEY = `MetaEtapa:${BUDGET}`;

let tables: Record<string, unknown>;
const upserts: Record<string, unknown>[] = [];


function fakeAdmin() {
  return {
    from(table: string) {
      const functionObjectnativecode = {
        select: () => functionObjectnativecode,
        eq: () => functionObjectnativecode,
        neq: () => functionObjectnativecode,
        in: () => functionObjectnativecode,
        order: () => functionObjectnativecode,
        limit: () => functionObjectnativecode,
        maybeSingle: async () => ({ data: tables[table] ?? null, error: null }),
        upsert: async (values: Record<string, unknown>) => {
          if (table === "ad_conversion_dispatches") {
            upserts.push(values);
            const before = tables.ad_conversion_dispatches as Record<string, unknown> | null;
            tables.ad_conversion_dispatches = { ...(before ?? {}), ...values };
          }
          return { error: null };
        },
      };
      return functionObjectnativecode;
    },
    rpc: async () => ({ data: "token-decifrado", error: null }),
  };
}

const ofPageWithUtmGoal = {
  phone_number: "5511988887777",
  source_metadata: { ad_platform: "site", ad_source_id: null, utm_source: "instagram" },
};
const doClickToWhatsApp = {
  phone_number: "5511988887777",
  source_metadata: { ad_platform: "meta_ads", ad_source_id: "ctwa-abc" },
};
const doGoogle = {
  phone_number: "5511988887777",
  source_metadata: {
    ad_platform: "google_ads",
    ad_source_id: "gclid-1",
    ad_raw: { click_identifiers: { gclid: "gclid-1" } },
  },
};

const rule = (extra: Record<string, unknown> = {}) => ({
  id: "r1",
  stage_id: BUDGET,
  event_name: KEY,
  meta_event: "InitiateCheckout",
  enabled: true,
  configured_at: "2026-01-01T00:00:00Z",
  ...extra,
});

function base(contact: unknown) {
  tables = {
    meta_ads_conversion_rules: rule(),
    ad_conversion_dispatches: null,
    crm_stages: { id: BUDGET },
    crm_leads: {
      id: LEAD,
      status: "open",
      value_cents: 900_00,
      currency: "BRL",
      closed_at: null,
      contact_id: CONTACT,
    },
    contacts: contact,
    ad_platform_connections: {
      dataset_id: "123456789012345",
      access_token_encrypted: "\\xdeadbeef",
      test_event_code: null,
      enabled: true,
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin() as never);
}

function changedOfStage(extra: Partial<EventRow> = {}): EventRow {
  return {
    id: "evt",
    organization_id: ORG,
    event_type: "lead.stage_changed",
    entity_kind: "crm_lead",
    entity_id: LEAD,
    payload: { to_stage_id: BUDGET },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: new Date().toISOString(),
    ...extra,
  };
}

const resend = (): EventRow =>
  changedOfStage({ event_type: "ad_conversion.retry_requested", payload: { event_name: KEY } });

interface EventSent {
  event_name: string;
  event_id: string;
  action_source: string;
  user_data: { ctwa_clid?: string; ph?: string[] };
  custom_data?: unknown;
}

function sent(spy: ReturnType<typeof vi.spyOn>): EventSent[] {
  return (spy.mock.calls as unknown[][]).map(
    (c) => (JSON.parse(String((c[1] as RequestInit).body)) as { data: EventSent[] }).data[0]!,
  );
}

const accepted = () =>
  vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

beforeEach(() => {
  upserts.length = 0;
  vi.restoreAllMocks();
});

describe("Meta's advertising business enters a stage with rules", () => {
  it("coming from the page: the standard event comes out over the phone, with no value, and is recorded", async () => {
    base(ofPageWithUtmGoal);
    const spy = accepted();

    const r = await conversaoDeEtapaMetaHandler.handle(changedOfStage());

    expect(r).toMatchObject({ consumer_key: "conversoes.etapa_meta", status: "ok" });
    const [event] = sent(spy);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(event?.event_name).toBe("InitiateCheckout");
    expect(event?.event_id).toBe(`${LEAD}:${KEY}`);
    expect(event?.action_source).toBe("system_generated");
    expect(event?.user_data.ph).toHaveLength(1);

    expect(event?.custom_data).toBeUndefined();
    expect(tables.ad_conversion_dispatches).toMatchObject({
      event_name: KEY,
      platform: "meta_ads",
      status: "sent",
      meta_event_name: "InitiateCheckout",
      value_cents: null,
    });
  });

  it("coming from click-to-WhatsApp: it comes out as a conversation, with the click", async () => {
    base(doClickToWhatsApp);
    tables.meta_ads_conversion_rules = rule({ meta_event: "LeadSubmitted" });
    const spy = accepted();

    await conversaoDeEtapaMetaHandler.handle(changedOfStage());

    const [event] = sent(spy);
    expect(event?.event_name).toBe("LeadSubmitted");
    expect(event?.action_source).toBe("business_messaging");
    expect(event?.user_data.ctwa_clid).toBe("ctwa-abc");
  });

  it("leaving and returning to the step does not send it again", async () => {
    base(ofPageWithUtmGoal);
    const spy = accepted();

    await conversaoDeEtapaMetaHandler.handle(changedOfStage());
    const r = await conversaoDeEtapaMetaHandler.handle(changedOfStage());

    expect(r.detail).toBe("ja_enviada");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("what can't come out", () => {
  it("Google lead does not go to Meta, and does not leave a line", async () => {
    base(doGoogle);
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(changedOfStage());

    expect(r.detail).toBe("etapa_sem_origem_meta");
    expect(spy).not.toHaveBeenCalled();
    expect(upserts).toHaveLength(0);
  });

  it("move before turning on the rule is not dumped", async () => {
    base(ofPageWithUtmGoal);
    tables.meta_ads_conversion_rules = rule({ configured_at: new Date().toISOString() });
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(
      changedOfStage({ created_at: "2026-01-02T00:00:00Z" }),
    );

    expect(r.detail).toBe("anterior_a_configuracao");
    expect(spy).not.toHaveBeenCalled();
  });

  it("rule off, or step without rule, stays quiet", async () => {
    base(ofPageWithUtmGoal);
    tables.meta_ads_conversion_rules = rule({ enabled: false });
    expect((await conversaoDeEtapaMetaHandler.handle(changedOfStage())).detail).toBe(
      "etapa_sem_regra_meta",
    );
    tables.meta_ads_conversion_rules = null;
    expect((await conversaoDeEtapaMetaHandler.handle(changedOfStage())).detail).toBe(
      "etapa_sem_regra_meta",
    );
  });

  it("closed stage (win/loss) does not send stage event", async () => {
    base(ofPageWithUtmGoal);
    tables.crm_stages = null;
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await conversaoDeEtapaMetaHandler.handle(changedOfStage());

    expect(r.detail).toBe("etapa_invalida");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("the resubmission uses the portrait, not the now rule", () => {
  it("rule changed after registration: registered event exits", async () => {
    base(ofPageWithUtmGoal);
    tables.meta_ads_conversion_rules = rule({ meta_event: "QualifiedLead" });
    tables.ad_conversion_dispatches = {
      status: "error",
      platform: "meta_ads",
      event_name: KEY,
      event_occurred_at: new Date().toISOString(),
      meta_event_name: "LeadSubmitted",
    };
    const spy = accepted();

    const r = await conversaoDeEtapaMetaHandler.handle(resend());

    expect(r.status).toBe("ok");
    expect(sent(spy)[0]?.event_name).toBe("LeadSubmitted");
  });

  it("other consumers do not handle the Goal stage event", async () => {
    base(ofPageWithUtmGoal);
    const spy = vi.spyOn(globalThis, "fetch");

    expect((await conversaoDeVendaHandler.handle(resend())).detail).toBe("outro_evento");
    expect((await conversaoDeQualificacaoHandler.handle(resend())).detail).toBe("outro_evento");

    expect((await conversaoDeVendaHandler.handle(changedOfStage())).detail).toBe("nao_e_ganho");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("o transporte", () => {
  const conversion = {
    organizationId: ORG,
    leadId: LEAD,
    eventoId: `${LEAD}:${KEY}`,
    ocorridoEm: new Date(),
    cliqueDeOrigem: "",
    telefone: "5511988887777",
    moeda: "BRL",
  };
  const credential = { datasetId: "1", accessToken: "t", testEventCode: null };

  it("step event without Goal name is declined without going to the network", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const r = await transporteMeta.enviar(credential, {
      ...conversion,
      evento: KEY,
      valorCentavos: null,
    });
    expect(r.tipo).toBe("permanente");
    expect(spy).not.toHaveBeenCalled();
  });

  it("the purchase continues to require value", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    const r = await transporteMeta.enviar(credential, {
      ...conversion,
      evento: "Purchase",
      eventoId: `${LEAD}:Purchase`,
      valorCentavos: null,
      eventoNaPlataforma: "InitiateCheckout",
    });
    expect(r.tipo).toBe("permanente");
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("the recommended screen", () => {


  it.each([
    ["ORÇAMENTO ENVIADO", "InitiateCheckout"],
    ["Proposal", "InitiateCheckout"],
    ["VISITA AGENDADA", "LeadSubmitted"],
    ["Qualified lead", "QualifiedLead"],
    ["COMPROU", null],
    ["New contact", null],
  ])("%s → %s", (name, expected) => {
    expect(eventoRecomendadoParaMeta(name, true)).toBe(expected);
  });
});
