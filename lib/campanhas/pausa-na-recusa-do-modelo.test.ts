import { beforeEach, describe, expect, it, vi } from "vitest";

import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";

const world = vi.hoisted(() => ({
  falha: { error_code: "", error_message: "" },
  envios: 0,
}));

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({
    knobs: { ...PACING_DEFAULTS, throttleMs: 0, jitterMaxMs: 0 },
    numberActivatedAt: null,
  }),
  loadPacingState: async () => ({ lastSentAt: null, sentToday: 0, numberActivatedAt: null }),
  recordSend: async () => undefined,
}));
vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: async (_admin: unknown, _org: string, contact: string) => ({ conversation_id: `conv:${contact}` }),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: async () => {
    world.envios += 1;
    return { id: `msg-${world.envios}`, status: "failed", ...world.falha };
  },
}));

import { rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";

type Row = Record<string, unknown>;

const NOW = new Date("2026-10-20T14:00:00.000Z");


function fakeAdmin(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(l: Row) => boolean> = [];
    let limit = Infinity;
    let patch: Row | null = null;
    const resolve = () => {
      const rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l))).slice(0, limit);
      if (patch) for (const l of rows) Object.assign(l, patch);
      return { data: rows, error: null, count: rows.length };
    };
    const b: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, method) {
          switch (method) {
            case "then":
              return (ok: (v: unknown) => unknown) => Promise.resolve(resolve()).then(ok);
            case "maybeSingle":
              return async () => ({ data: resolve().data[0] ?? null, error: null });
            case "update":
              return (p: Row) => ((patch = p), b);
            case "eq":
              return (column: string, value: unknown) => {
                if (column === "organizations.status") filters.push((l) => (l.organizations as Row).status === value);
                else filters.push((l) => l[column] === value);
                return b;
              };
            case "in":
              return (column: string, values: unknown[]) => (filters.push((l) => values.includes(l[column])), b);
            case "gte":
              return (column: string, value: string) => (filters.push((l) => String(l[column] ?? "") >= value), b);
            case "not":
              return (column: string) => (filters.push((l) => l[column] != null), b);
            case "limit":
              return (n: number) => ((limit = n), b);
            default:
              return () => b;
          }
        },
      },
    );
    return b;
  };
  return { from: from } as never;
}

function scenario() {
  const contact = (id: string) => ({
    id,
    name: id,
    display_name: null,
    phone_number: "+5581999990000",
    is_blocked: false,
    is_personal: false,
    is_anonymized: false,
    consent: null,
  });
  const recipient = (id: string, contactId: string): Row => ({
    id,
    campaign_id: "camp",
    status: "pending",
    sent_at: null,
    contact_id: contactId,
    recipient_address: null,
    rendered_body: "Oi Ana, a promoção começou",
    variables: { modelo: { "1": "Ana" } },
    contacts: contact(contactId),
  });
  const tables: Record<string, Row[]> = {
    campaigns: [
      {
        id: "camp",
        organization_id: "org-1",
        channel_session_id: "oficial",
        name: "promo",
        message_mode: "template",
        provider_template_name: "promo_outubro",
        provider_template_language: "pt_BR",
        message_body: null,
        content_version: 1,
        intervalo_segundos: null,
        janela_inicio_hora: null,
        janela_fim_hora: null,
        teto_diario: null,
        teto_horario: null,
        status: "running",
        started_at: "2026-10-20T11:00:00.000Z",
        paused_at: null,
        organizations: { status: "active" },
      },
    ],
    campaign_recipients: [recipient("r-ana", "ana"), recipient("r-bia", "bia")],
    campaign_channel_sessions: [],
    channel_sessions: [{ id: "oficial", organization_id: "org-1", status: "WORKING", daily_message_limit: null }],
  };
  return { admin: fakeAdmin(tables), tabelas: tables };
}

beforeEach(() => {
  world.envios = 0;
});

describe("round: platform rejects the template on the first send", () => {
  it.each([
    ["meta_132000: (#132000) Number of parameters does not match the expected number of params", "132000"],
    ["meta_132001: (#132001) Template name does not exist in the translation", "132001"],
    ["meta_132015: (#132015) Template is paused", "132015"],


    ["parceiro_132012: Parameter format does not match format in the created template", "132012"],
  ])("⭐ %s → campaign pauses with the reason", async (text, code) => {
    world.falha = { error_code: `${text.split("_")[0]}_error`, error_message: text };
    const { admin, tabelas: tables } = scenario();

    const r = await rodarUmaRodadaDeCampanha(admin, NOW);

    const campaign = tables.campaigns![0]!;
    expect(r.detalhe).toContain(`pausada:${code}`);
    expect(campaign.status).toBe("paused");
    expect(campaign.failure_code).toBe(code);
    expect(campaign.failure_detail).toEqual(expect.any(String));
    expect(campaign.failure_detail).not.toBe(text);
    expect(tables.campaign_recipients!.find((d) => d.id === "r-ana")!.last_error_code).toBe(code);


    await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + 60_000));
    expect(world.envios).toBe(1);
    expect(tables.campaign_recipients!.find((d) => d.id === "r-bia")!.status).toBe("pending");
  });
});

describe("round: personal or transient failures do NOT pause the campaign", () => {
  it.each([
    ["meta_131026: (#131026) Message undeliverable", "131026"],
    ["meta_500: http_500", "500"],
    ["fetch failed", "send_failed"],
  ])("%s → continues to the next contact", async (text, code) => {
    world.falha = { error_code: "meta_error", error_message: text };
    const { admin, tabelas: tables } = scenario();

    await rodarUmaRodadaDeCampanha(admin, NOW);

    expect(tables.campaigns![0]!.status).toBe("running");
    expect(tables.campaign_recipients!.find((d) => d.id === "r-ana")!.last_error_code).toBe(code);
  });

  it("meta_130429: (#130429) Rate limit hit → recipient returns to the queue", async () => {
    world.falha = { error_code: "meta_error", error_message: "meta_130429: (#130429) Rate limit hit" };
    const { admin, tabelas: tables } = scenario();

    await rodarUmaRodadaDeCampanha(admin, NOW);

    expect(tables.campaigns![0]!.status).toBe("running");
    const ana = tables.campaign_recipients!.find((d) => d.id === "r-ana")!;
    expect(ana.status).toBe("pending");
    expect(ana.last_error_code).toBe("limite_de_velocidade");
  });
});
