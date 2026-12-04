import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { montarEvento } from "@/lib/plataformas-de-anuncio/google/data-manager";
import { telefoneCriptografado, telefoneE164 } from "@/lib/plataformas-de-anuncio/google/telefone";
import type { ConversaoOffline, CredencialDeConversao } from "@/lib/plataformas-de-anuncio/types";

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(),
  admin: vi.fn(),
  atribuicao: vi.fn(),
  credencial: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/conversoes/leitura-da-atribuicao", () => ({ lerAtribuicao: mocks.atribuicao }));
vi.mock("@/lib/plataformas-de-anuncio/credenciais", () => ({ lerCredencial: mocks.credencial }));
vi.mock("@/lib/plataformas-de-anuncio/registry", () => ({
  ehPlataformaConhecida: (p: string) => ["google_ads", "meta_ads"].includes(p),
  transporteDe: () => ({ enviar: mocks.enviar }),
}));

const { conversaoDeVendaHandler: conversionOfSaleHandler } = await import("@/lib/conversoes/envio.handler");

let lead: Record<string, unknown>;
let records: Record<string, Record<string, unknown>>;
const row: EventRow = {
  id: "e",
  entity_id: "lead",
  entity_kind: "crm_lead",
  organization_id: "org",
  event_type: "lead.won",
  payload: {},
  metadata: {},
  attempts: 0,
  consumed_by: [],
  created_at: "2026-09-27T10:00:00.000Z",
};

function credentialGoogle(modo: "obrigatorio" | "quando_houver" | "nunca") {
  return {
    ok: true,
    credencial: {
      datasetId: "1234567890",
      accessToken: "",
      testEventCode: null,
      google: {
        api: "data_manager",
        refreshToken: "r",
        customerId: "1234567890",
        loginCustomerId: null,
        conversionActionId: "99",
        modoDeValorDaVenda: modo,
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  records = {};
  lead = {
    id: "lead",
    status: "won",
    value_cents: null,
    currency: "BRL",
    closed_at: "2026-09-27T09:00:00.000Z",
    contact_id: "contato",
  };
  mocks.enviar.mockResolvedValue({ tipo: "ok" });
  mocks.atribuicao.mockResolvedValue({
    temAtribuicao: true,
    atribuicao: {
      plataforma: "google_ads",
      cliqueDeOrigem: "G1",
      telefone: "5531999998888",
      identificadoresGoogle: { gclid: "G1" },
    },
  });
  mocks.credencial.mockResolvedValue(credentialGoogle("obrigatorio"));
  mocks.admin.mockReturnValue({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters[k] = v;
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === "crm_leads"
              ? lead
              : table === "ad_conversion_dispatches"
                ? (records[String(filters.event_name)] ?? null)
                : null,
          error: null,
        }),
        upsert: async (d: Record<string, unknown>) => {
          records[String(d.event_name)] = { ...records[String(d.event_name)], ...d };
          return { error: null };
        },
      };
      return q;
    },
  });
});

describe("selling worthless on Google", () => {
  it("mandatory mode (historical default) does not send and register no_value", async () => {
    expect(await conversionOfSaleHandler.handle(row)).toMatchObject({ detail: "sem_valor" });
    expect(mocks.enviar).not.toHaveBeenCalled();
    expect(records.Purchase).toMatchObject({ status: "skipped", reason: "sem_valor" });
  });
  it("when_there mode sends the purchase WITHOUT value — never as zero", async () => {
    mocks.credencial.mockResolvedValue(credentialGoogle("quando_houver"));
    expect(await conversionOfSaleHandler.handle(row)).toMatchObject({ status: "ok" });
    expect(mocks.enviar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ evento: "Purchase", valorCentavos: null }),
    );
    expect(records.Purchase).toMatchObject({ status: "sent", value_cents: null });
  });
  it("when_there mode takes the value when it exists", async () => {
    mocks.credencial.mockResolvedValue(credentialGoogle("quando_houver"));
    lead.value_cents = 150_00;
    await conversionOfSaleHandler.handle(row);
    expect(mocks.enviar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ valorCentavos: 150_00 }),
    );
  });
  it("mode never sends worthless even when the business has value", async () => {
    mocks.credencial.mockResolvedValue(credentialGoogle("nunca"));
    lead.value_cents = 150_00;
    await conversionOfSaleHandler.handle(row);
    expect(mocks.enviar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ valorCentavos: null }),
    );
    expect(records.Purchase).toMatchObject({ status: "sent", value_cents: null });
  });
  it("without connection, the worthless sale continues to be registered as valueless", async () => {
    mocks.credencial.mockResolvedValue({ ok: false, motivo: "sem_conexao" });
    expect(await conversionOfSaleHandler.handle(row)).toMatchObject({ detail: "sem_valor" });
  });
  it("the Meta continues to demand value, even with a Google value mode in the credential", async () => {
    mocks.atribuicao.mockResolvedValue({
      temAtribuicao: true,
      atribuicao: { plataforma: "meta_ads", cliqueDeOrigem: "ctwa", telefone: null },
    });
    mocks.credencial.mockResolvedValue(credentialGoogle("quando_houver"));
    expect(await conversionOfSaleHandler.handle(row)).toMatchObject({ detail: "sem_valor" });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
});

describe("encrypted phone", () => {
  const hash = (v: string) => createHash("sha256").update(v).digest("hex");
  it("normalizes to E.164 with + before encrypting", () => {
    expect(telefoneE164("+55 (31) 99999-8888")).toBe("+5531999998888");
    expect(telefoneCriptografado("5531999998888")).toBe(hash("+5531999998888"));
  });
  it("impossible number does not become an identifier", () => {
    expect(telefoneCriptografado("123")).toBeNull();
    expect(telefoneCriptografado(null)).toBeNull();
    expect(telefoneCriptografado("1".repeat(16))).toBeNull();
  });

  const credential = (sendPhone: boolean): CredencialDeConversao => ({
    datasetId: "1234567890",
    accessToken: "",
    testEventCode: null,
    google: {
      api: "data_manager",
      refreshToken: "r",
      customerId: "123-456-7890",
      loginCustomerId: null,
      conversionActionId: "99",
      enviarTelefone: sendPhone,
    },
  });
  const conversion: ConversaoOffline = {
    organizationId: "org",
    leadId: "lead",
    evento: "Purchase",
    eventoId: "lead:Purchase",
    ocorridoEm: new Date("2026-09-27T09:00:00Z"),
    cliqueDeOrigem: "G1",
    identificadoresGoogle: { gclid: "G1" },
    telefone: "5531999998888",
    valorCentavos: null,
    moeda: "BRL",
  };

  it("the Data Manager only takes the phone when the organization calls, always in HEX hash", () => {
    const disabled = montarEvento(credential(false), conversion) as Record<string, unknown>;
    expect(disabled).not.toHaveProperty("encoding");
    expect(JSON.stringify(disabled)).not.toContain("5531999998888");
    expect(JSON.stringify(disabled)).not.toContain("userData");

    const enabled = montarEvento(credential(true), conversion) as {
      encoding: string;
      events: Array<Record<string, unknown>>;
    };
    expect(enabled.encoding).toBe("HEX");
    expect(enabled.events[0]).toMatchObject({
      adIdentifiers: { gclid: "G1" },
      userData: { userIdentifiers: [{ phoneNumber: hash("+5531999998888") }] },
    });
    expect(JSON.stringify(enabled)).not.toContain("5531999998888");
    expect(enabled.events[0]).not.toHaveProperty("conversionValue");
  });
  it("no click event does not invent adIdentifiers", () => {
    const withoutClick = montarEvento(credential(true), {
      ...conversion,
      identificadoresGoogle: undefined,
      cliqueDeOrigem: "",
    }) as { events: Array<Record<string, unknown>> };
    expect(withoutClick.events[0]).not.toHaveProperty("adIdentifiers");
    expect(withoutClick.events[0]).toHaveProperty("userData");
  });
});
