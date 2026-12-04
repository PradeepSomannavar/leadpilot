import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  contato: null as Record<string, unknown> | null,
  fase: "rota" as "rota" | "conversao",
  inseridos: [] as Array<{ tabela: string; valores: Record<string, unknown> }>,
  upserts: [] as Array<{ tabela: string; valores: Record<string, unknown> }>,
  criarLead: vi.fn(async (..._args: unknown[]) => ({ id: "lead-1" })),
  registrarCaptacao: vi.fn(async (..._args: unknown[]) => undefined),
}));

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "33333333-3333-3333-3333-333333333333";
const LEAD = "22222222-2222-2222-2222-222222222222";
const TOKEN = "token-do-elementor-0001";
const FBC_OF_FORM = "fb.1.1750000000000.IwAR-e2e-fbc";
const FBP_OF_FORM = "fb.1.1750000000000.778899";

const SOURCE = {
  id: "fonte-1",
  name: "Formulário do site",
  organization_id: ORG,
  secret_encrypted: null,
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-1",
  field_map: {},
  form_fields: [],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,
  update_existing_lead_on_capture: false,
};

function sendingOfElementor(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "form[id]": "57e8a20",
    "form[name]": "form conversao",
    "fields[name][id]": "name",
    "fields[name][type]": "text",
    "fields[name][title]": "Name",
    "fields[name][value]": "Maria Teste",
    "fields[email][id]": "email",
    "fields[email][type]": "email",
    "fields[email][title]": "Email",
    "fields[email][value]": "maria.teste@example.com",
    "fields[Telefone][id]": "Phone",
    "fields[Telefone][type]": "tel",
    "fields[Telefone][title]": "Phone",
    "fields[Telefone][value]": "11 98888-7777",
    "fields[fbclid][id]": "fbclid",
    "fields[fbclid][type]": "hidden",
    "fields[fbclid][value]": "IwAR-e2e-1",
    "fields[fbc][id]": "fbc",
    "fields[fbc][type]": "hidden",
    "fields[fbc][value]": FBC_OF_FORM,
    "fields[fbp][id]": "fbp",
    "fields[fbp][type]": "hidden",
    "fields[fbp][value]": FBP_OF_FORM,
    "fields[message][id]": "message",
    "fields[message][type]": "textarea",
    "fields[message][title]": "Message",
    "fields[message][value]": "Quero um orçamento",
    ...extra,
  };
}

const CONNECTION_ACTIVE = {
  dataset_id: "123456789012345",
  access_token_encrypted: "\\xdeadbeef",
  test_event_code: null,
  enabled: true,
};

const LEAD_WON = {
  id: LEAD,
  status: "won",
  value_cents: 497_00,
  currency: "BRL",
  closed_at: new Date().toISOString(),
  contact_id: CONTACT,
};

function response(table: string): { data: unknown; error: unknown } {
  const inserted = (t: string) => h.inseridos.some((i) => i.tabela === t);
  if (table === "webhook_sources") return { data: SOURCE, error: null };
  if (table === "contacts") {
    if (h.fase === "conversao") return { data: h.contato, error: null };
    return inserted("contacts") ? { data: { id: CONTACT }, error: null } : { data: null, error: null };
  }
  if (table === "crm_leads") return { data: LEAD_WON, error: null };
  if (table === "ad_platform_connections") return { data: CONNECTION_ACTIVE, error: null };
  return { data: null, error: null };
}

function chain(tableLocal: string): unknown {
  const proxy: unknown = new Proxy(() => undefined, {
    get(_target, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(response(tableLocal));
      if (prop === "insert") {
        return (values: Record<string, unknown>) => {
          h.inseridos.push({ tabela: tableLocal, valores: values });
          return proxy;
        };
      }
      if (prop === "upsert") {
        return (valuesLocal: Record<string, unknown>) => {
          h.upserts.push({ tabela: tableLocal, valores: valuesLocal });
          return proxy;
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tableLocal2: string) => chain(tableLocal2),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      h.rpc.push({ fn, args });
      if (fn === "fn_estampar_atribuicao_de_anuncio") {
        h.contato = {
          phone_number: "+5511988887777",
          source_metadata: args.p_metadata as Record<string, unknown>,
        };
        return { data: null, error: null };
      }
      return { data: "token-decifrado", error: null };
    },
  }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));
vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefoneComNome: async () => null,
}));
vi.mock("@/lib/webhooks/captacao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  registrarCaptacao: h.registrarCaptacao,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: h.criarLead,
  updateLeadHandler: vi.fn(async () => ({ id: "lead-1" })),
  moveLeadHandler: vi.fn(async () => ({ id: "lead-1" })),
}));
vi.mock("@/lib/conversoes/valor-da-conversa", () => ({ lerValorDaConversa: vi.fn() }));
vi.mock("@/lib/channels/conversao-pelo-canal", () => ({ canalQueReportaConversao: vi.fn(async () => null) }));

import { POST } from "@/app/api/v1/webhooks/in/[token]/route";
import { processarConversao } from "@/lib/conversoes/envio.handler";
import type { EventRow } from "@/lib/event-log/dispatcher";

function capture(bodyLocal: Record<string, unknown>): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, {
    method: "POST",
    body: JSON.stringify(bodyLocal),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ token: TOKEN }) });
}

function eventOfSale(): EventRow {
  return {
    id: "evt-1",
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
}

function eventSent(spy: ReturnType<typeof vi.spyOn>) {
  const init = spy.mock.calls[0]?.[1] as RequestInit;
  return (
    JSON.parse(String(init.body)) as {
      data: Array<{
        action_source: string;
        messaging_channel?: string;
        user_data: { ctwa_clid?: string; ph?: string[]; fbc?: string; fbp?: string };
        custom_data?: { value: number; currency: string };
      }>;
    }
  ).data[0]!;
}

const callsOfStamp = () =>
  h.rpc.filter((c) => c.fn === "fn_estampar_atribuicao_de_anuncio");

beforeEach(() => {
  h.rpc.length = 0;
  h.contato = null;
  h.fase = "rota";
  h.inseridos.length = 0;
  h.upserts.length = 0;
  h.criarLead.mockClear();
  h.registrarCaptacao.mockClear();
  vi.restoreAllMocks();
});

describe("Form-ad click reaches the sale through route and conversion", () => {
  it("HOP 1: Elementor fbclid is stamped on contact through first-touch RPC", async () => {
    const r = await capture(sendingOfElementor());

    expect(r.status).toBe(200);
    const stamps = callsOfStamp();
    expect(stamps).toHaveLength(1);
    const meta = stamps[0]!.args.p_metadata as Record<string, unknown>;
    expect(stamps[0]!.args.p_org).toBe(ORG);
    expect(stamps[0]!.args.p_contact).toBe(CONTACT);
    expect(meta.ad_platform).toBe("meta_ads");
    expect(meta.ad_source_id).toBe("IwAR-e2e-1");
    expect(meta.ad_click_source).toBe("site");
    expect(meta.fbc).toBe(FBC_OF_FORM);
    expect(meta.fbp).toBe(FBP_OF_FORM);
    expect(h.inseridos.find((i) => i.tabela === "contacts")!.valores.source_metadata).toMatchObject({
      fbclid: "IwAR-e2e-1",
    });
  });

  it("HOP 2: the contact sale reaches Meta with route-stamped fbc/fbp", async () => {
    await capture(sendingOfElementor());
    h.fase = "conversao";
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    const r = await processarConversao(eventOfSale());

    expect(r.status).toBe("ok");
    const ev = eventSent(spy);
    expect(ev.action_source).toBe("system_generated");
    expect(ev.user_data.fbc).toBe(FBC_OF_FORM);
    expect(ev.user_data.fbp).toBe(FBP_OF_FORM);
    expect(ev.user_data.ctwa_clid).toBeUndefined();
    expect(h.upserts.at(-1)?.valores.status).toBe("sent");
  });

  it("CONTROL: the same submission WITHOUT ad keys stamps nothing", async () => {
    const withoutAd = sendingOfElementor();
    delete withoutAd["fields[fbclid][id]"];
    delete withoutAd["fields[fbclid][type]"];
    delete withoutAd["fields[fbclid][value]"];
    delete withoutAd["fields[fbc][id]"];
    delete withoutAd["fields[fbc][type]"];
    delete withoutAd["fields[fbc][value]"];
    delete withoutAd["fields[fbp][id]"];
    delete withoutAd["fields[fbp][type]"];
    delete withoutAd["fields[fbp][value]"];

    const r = await capture(withoutAd);

    expect(r.status).toBe(200);
    expect(callsOfStamp()).toHaveLength(0);
    const contact = h.inseridos.find((i) => i.tabela === "contacts")!.valores.source_metadata as Record<
      string,
      unknown
    >;
    expect(contact.fbclid).toBeUndefined();
  });

  it("CONTROL: no phone, click or fbc/fbp rejects the sale with existing wording", async () => {
    h.fase = "conversao";
    h.contato = { phone_number: null, source_metadata: { ad_platform: "site", ad_click_source: "site" } };
    const spy = vi.spyOn(globalThis, "fetch");

    const r = await processarConversao(eventOfSale());

    const row = h.upserts.at(-1)?.valores;
    expect(row?.status).toBe("error");
    expect(row?.reason).toBe("recusado_pela_plataforma");
    expect(String(row?.detail)).toBe(
      "Without the ad click and without a phone on the contact, Meta has no way to recognize the customer.",
    );
    expect(spy).not.toHaveBeenCalled();
    expect(r.status).toBe("skipped");
    expect(r.detail).toBe("recusado_pela_plataforma");
  });

  it("A lead losing its phone can still sell because stamped fbc provides identity", async () => {
    await capture(sendingOfElementor());
    h.fase = "conversao";
    h.contato = { ...(h.contato as object), phone_number: null };
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

    const r = await processarConversao(eventOfSale());

    expect(r.status).toBe("ok");
    const ev = eventSent(spy);
    expect(ev.action_source).toBe("system_generated");
    expect(ev.user_data.fbc).toBe(FBC_OF_FORM);
    expect(ev.user_data.fbp).toBe(FBP_OF_FORM);
    expect(ev.user_data.ph).toBeUndefined();
    expect(ev.custom_data).toEqual({ value: 497, currency: "BRL" });
  });
});
