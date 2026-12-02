import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { conversaoDeQualificacaoHandler } from "@/lib/conversoes/qualificacao.handler";
import { conversaoDeVendaHandler } from "@/lib/conversoes/envio.handler";

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(),
  consultar: vi.fn(),
  admin: vi.fn(),
  atribuicao: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/conversoes/leitura-da-atribuicao", () => ({ lerAtribuicao: mocks.atribuicao }));
vi.mock("@/lib/plataformas-de-anuncio/credenciais", () => ({
  lerCredencial: async () => ({
    ok: true,
    credencial: {
      testEventCode: null,
      google: { conversionActionId: "compra", api: "data_manager" },
    },
  }),
}));
vi.mock("@/lib/plataformas-de-anuncio/registry", () => ({
  ehPlataformaConhecida: (p: string) => ["google_ads", "meta_ads"].includes(p),
  transporteDe: () => ({ enviar: mocks.enviar, consultar: mocks.consultar }),
}));

const STAGE = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const occurredIn = "2026-09-24T02:00:00.000Z";
const row: EventRow = {
  id: "e",
  entity_id: "lead",
  entity_kind: "crm_lead",
  organization_id: "org",
  event_type: "lead.stage_changed",
  payload: { to_stage_id: STAGE },
  metadata: {},
  attempts: 0,
  consumed_by: [],
  created_at: occurredIn,
};
let records: Record<string, Record<string, unknown>>;
let queries: Array<{ tabela: string; filtros: Record<string, unknown> }>;
let config: Record<string, unknown> | null;
let errorReading: boolean;
let stageThere: boolean;
let links: Array<{ id: string }>;

beforeEach(() => {
  vi.clearAllMocks();
  records = {};
  queries = [];
  errorReading = false;
  stageThere = true;
  links = [];
  config = {
    id: "regra",
    stage_id: STAGE,
    event_name: "QualifiedLead",
    label: "Qualified lead",
    google_action_id: "42",
    category: "QUALIFIED_LEAD",
    included_in_conversions: true,
    channel: "todos",
    enabled: true,
    configured_at: "2026-09-24T01:00:00Z",
  };
  mocks.enviar.mockResolvedValue({ tipo: "ok" });
  mocks.consultar.mockResolvedValue({ tipo: "ok" });
  mocks.atribuicao.mockResolvedValue({
    temAtribuicao: true,
    atribuicao: {
      plataforma: "google_ads",
      cliqueDeOrigem: "braid",
      telefone: null,
      identificadoresGoogle: { wbraid: "braid" },
    },
  });
  mocks.admin.mockReturnValue({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      queries.push({ tabela: table, filtros: filters });
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters[k] = v;
          return q;
        },
        limit: async () => ({ data: table === "crm_lead_links" ? links : [], error: null }),
        maybeSingle: async () => {
          if (errorReading) return { data: null, error: { message: "offline" } };
          const data =
            table === "ad_conversion_dispatches"
              ? (records[String(filters.event_name)] ?? null)
              : table === "google_ads_conversion_rules"
                ? config && filters.stage_id === config.stage_id
                  ? config
                  : null
                : table === "crm_stages"
                  ? stageThere
                    ? { id: STAGE }
                    : null
                  : {
                      id: "lead",
                      status: "open",
                      contact_id: "contato",
                      value_cents: null,
                      currency: "BRL",
                      closed_at: null,
                    };
          return { data, error: null };
        },
        upsert: async (dataLocal: Record<string, unknown>) => {
          records[String(dataLocal.event_name)] = { ...records[String(dataLocal.event_name)], ...dataLocal };
          return { error: null };
        },
      };
      return q;
    },
  });
});

describe("qualification by stage", () => {
  it("sends no value in the action itself and preserves date, type of click and organization", async () => {
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({
      consumer_key: "conversoes.qualificacao",
      status: "ok",
    });
    expect(mocks.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ google: expect.objectContaining({ conversionActionId: "42" }) }),
      expect.objectContaining({
        evento: "QualifiedLead",
        eventoId: "lead:QualifiedLead",
        valorCentavos: null,
        ocorridoEm: new Date(occurredIn),
        identificadoresGoogle: { wbraid: "braid" },
      }),
    );
    expect(records.QualifiedLead).toMatchObject({
      event_occurred_at: occurredIn,
      google_action_id: "42",
      status: "sent",
    });
    expect(
      queries.every(
        (q) =>
          (q.tabela === "ad_conversion_dispatches" && !Object.keys(q.filtros).length) ||
          q.filtros.organization_id === "org",
      ),
    ).toBe(true);
  });
  it("the same qualification is not resubmitted when leaving and returning to the stage", async () => {
    await conversaoDeQualificacaoHandler.handle(row);
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({
      detail: "ja_enviada",
    });
    expect(mocks.enviar).toHaveBeenCalledOnce();
  });
  it("stage not chosen does not qualify", async () => {
    await conversaoDeQualificacaoHandler.handle({ ...row, payload: { to_stage_id: OTHER } });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("step from another organization is not accepted", async () => {
    stageThere = false;
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({
      detail: "etapa_invalida",
    });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("does not send movement prior to activation or invent absent time", async () => {
    expect(
      await conversaoDeQualificacaoHandler.handle({ ...row, created_at: "2026-09-23T00:00:00Z" }),
    ).toMatchObject({ detail: "anterior_a_configuracao" });
    expect(
      await conversaoDeQualificacaoHandler.handle({ ...row, created_at: undefined }),
    ).toMatchObject({ detail: "sem_etapa_ou_data" });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("query protocol in the original action even after changing the rule", async () => {
    mocks.enviar.mockResolvedValue({ tipo: "processando", protocolo: "p", detalhe: "aguardando" });
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({ status: "retry" });
    config = null;
    expect(
      await conversaoDeQualificacaoHandler.handle({
        ...row,
        event_type: "ad_conversion.retry_requested",
        payload: { event_name: "QualifiedLead" },
      }),
    ).toMatchObject({ status: "ok" });
    expect(mocks.enviar).toHaveBeenCalledOnce();
    expect(mocks.consultar).toHaveBeenCalledWith(
      expect.objectContaining({ google: expect.objectContaining({ conversionActionId: "42" }) }),
      "p",
    );
  });
  it("a qualification does not trigger the consumer to purchase and vice versa", async () => {
    expect(
      await conversaoDeVendaHandler.handle({
        ...row,
        event_type: "ad_conversion.retry_requested",
        payload: { event_name: "QualifiedLead" },
      }),
    ).toMatchObject({ detail: "outro_evento" });
    expect(
      await conversaoDeQualificacaoHandler.handle({
        ...row,
        event_type: "ad_conversion.retry_requested",
        payload: {},
      }),
    ).toMatchObject({ detail: "outro_evento" });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("doesn't send Meta source qualification to Google", async () => {
    mocks.atribuicao.mockResolvedValue({
      temAtribuicao: true,
      atribuicao: { plataforma: "meta_ads", cliqueDeOrigem: "ctwa", telefone: null },
    });
    await conversaoDeQualificacaoHandler.handle(row);
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("reading error schedules retry instead of authorizing sending", async () => {
    errorReading = true;
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({ status: "retry" });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });

  it("new step rule uses the event name itself and the action itself", async () => {
    config = { ...config!, event_name: `Etapa:${STAGE}`, google_action_id: "77" };
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({ status: "ok" });
    expect(mocks.enviar).toHaveBeenCalledWith(
      expect.objectContaining({ google: expect.objectContaining({ conversionActionId: "77" }) }),
      expect.objectContaining({ evento: `Etapa:${STAGE}`, eventoId: `lead:Etapa:${STAGE}` }),
    );
    expect(records[`Etapa:${STAGE}`]).toMatchObject({ status: "sent", google_action_id: "77" });
  });
  it("rule off does not send", async () => {
    config = { ...config!, enabled: false };
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({
      detail: "etapa_sem_qualificacao",
    });
    expect(mocks.enviar).not.toHaveBeenCalled();
  });
  it("channel filter: only WhatsApp does not send business without a linked conversation", async () => {
    config = { ...config!, channel: "whatsapp" };
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({
      detail: "canal_fora_da_regra",
    });
    links = [{ id: "vinculo" }];
    expect(await conversaoDeQualificacaoHandler.handle(row)).toMatchObject({ status: "ok" });
    expect(mocks.enviar).toHaveBeenCalledOnce();
  });
  it("resending a new stage does not trigger the purchase consumer", async () => {
    expect(
      await conversaoDeVendaHandler.handle({
        ...row,
        event_type: "ad_conversion.retry_requested",
        payload: { event_name: `Etapa:${STAGE}` },
      }),
    ).toMatchObject({ detail: "outro_evento" });
  });
});
