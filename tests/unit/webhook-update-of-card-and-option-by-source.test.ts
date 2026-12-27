import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  registrar: vi.fn(async () => undefined),
  criarLead: vi.fn(async () => ({ id: "lead-1" })),
  atualizarLead: vi.fn(async (...args: unknown[]) => ({ id: "lead-1" })),
  moverLead: vi.fn(async (...args: unknown[]) => ({ id: "lead-1" })),

  leituras: new Map<string, Array<Record<string, unknown>>>(),
}));


function chain(table: string): unknown {
  const next = (): Record<string, unknown> => {
    const queue = h.leituras.get(table) ?? [];
    if (queue.length === 0) return { data: null, error: null };
    if (queue.length > 1) return queue.shift() as Record<string, unknown>;
    return queue[0] as Record<string, unknown>;
  };
  const proxy: unknown = new Proxy(() => undefined, {
    get(target, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(next());
      return () => proxy;
    },
  });
  return proxy;
}


const SOURCE_ENABLED = {
  id: "fonte-1",
  name: "Integração do diagnóstico",
  organization_id: "org-1",
  secret_encrypted: null,
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-1",
  field_map: {},
  form_fields: [],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,
  update_existing_lead_on_capture: true,
};

const SOURCE_DISABLED = { ...SOURCE_ENABLED, update_existing_lead_on_capture: false };


const CARD_OF_SOURCE_1 = {
  id: "lead-1",
  contact_id: "contato-1",
  webhook_source_id: "fonte-1",


  title: "Joana",
  custom_fields: { valor_pago: "100", area_ha: "2" },
  pipeline_id: "pipe-1",
  stage_id: "stage-1",
};

const STAGES = [
  { id: "stage-1", name: "Sign-up", position: 1 },
  { id: "stage-2", name: "Pagou", position: 2 },
];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: chain, rpc: async () => ({ data: {}, error: null }) }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/lead-capture", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordLeadCapture: h.registrar,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: h.criarLead,
  updateLeadHandler: h.atualizarLead,
  moveLeadHandler: h.moverLead,
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));

import { POST } from "@/app/api/v1/webhooks/in/[token]/route";

const TOKEN = "token-da-fonte-0001";

async function send(body: Record<string, unknown>): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return (await POST(req, { params: Promise.resolve({ token: TOKEN }) })) as Response;
}


const SEND_WITH_DATA_NEW = {
  external_id: "ext-1",
  nome: "Joana",
  telefone: "+5511999990000",
  valor_pago: "250",
};


function outcome(): string | undefined {
  const calls = h.registrar.mock.calls as unknown as Array<
    [unknown, { outcome?: string }]
  >;
  return calls.at(-1)?.[1]?.outcome;
}

beforeEach(() => {
  h.registrar.mockClear();
  h.criarLead.mockClear();
  h.atualizarLead.mockClear();
  h.moverLead.mockClear();
  h.leituras.clear();
  h.leituras.set("crm_stages", [{ data: STAGES, error: null }]);
});

describe("the font option decides whether the resending writes to the card (#2316)", () => {
  it("⭐ option OFF: sending new data DOES NOT touch the card", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_DISABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_OF_SOURCE_1, error: null }]);

    const response = await send(SEND_WITH_DATA_NEW);

    expect(
      h.atualizarLead,
      "a opção desligada deixou a integração reescrever o card — é a edição manual do vendedor indo embora",
    ).not.toHaveBeenCalled();
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { lead_id: "lead-1" } });
  });

  it("column MISSING (installation without migration applied) is turned off, not turned on", async () => {
    const withoutColumn = { ...SOURCE_ENABLED } as Record<string, unknown>;
    delete withoutColumn.update_existing_lead_on_capture;
    h.leituras.set("webhook_sources", [{ data: withoutColumn, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_OF_SOURCE_1, error: null }]);

    await send(SEND_WITH_DATA_NEW);

    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
  });

  it("⭐ option ON, but the card was born in ANOTHER source: it doesn't write", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [
      { data: { ...CARD_OF_SOURCE_1, webhook_source_id: "fonte-2" }, error: null },
    ]);

    const response = await send(SEND_WITH_DATA_NEW);

    expect(
      h.atualizarLead,
      "a fonte A reescreveu o card que nasceu na fonte B",
    ).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
    expect(response.status).toBe(200);
  });

  it("⭐ card WITHOUT stamped font (before the column): when in doubt, do not write", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [
      { data: { ...CARD_OF_SOURCE_1, webhook_source_id: null }, error: null },
    ]);

    await send(SEND_WITH_DATA_NEW);

    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
  });

  it("⭐ the requested step also respects the gate: with the option turned off, the card does not move", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_DISABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_OF_SOURCE_1, error: null }]);

    await send({ ...SEND_WITH_DATA_NEW, stage: "Pagou" });

    expect(h.moverLead, "o reenvio moveu o card com a opção desligada").not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
  });
});

describe("with the option ON, the card ruler of the source itself continues to apply (#2316)", () => {
  it("new data on the card FROM THIS source: updates and the outcome is updated", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_OF_SOURCE_1, error: null }]);

    const response = await send(SEND_WITH_DATA_NEW);

    expect(h.atualizarLead.mock.calls[0]?.[3]).toEqual({
      custom_fields: { valor_pago: "250" },
    });
    expect(outcome()).toBe("atualizado");
    expect(response.status).toBe(200);
  });

  it("identical forwarding remains idempotent even with the option turned on", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_OF_SOURCE_1, error: null }]);

    await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "100",
      area_ha: "2",
    });

    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
  });

  it("the card from ANOTHER source, with the SAME external_id, does not even receive the step", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [
      { data: { ...CARD_OF_SOURCE_1, webhook_source_id: "fonte-2" }, error: null },
    ]);

    await send({ ...SEND_WITH_DATA_NEW, stage: "Pagou" });

    expect(h.moverLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
  });
});

describe("ANONYMIZED card holder does not receive data back when resending (#2316, LGPD)", () => {
  const CARD_ANONYMIZED = { ...CARD_OF_SOURCE_1, title: "Cliente Anonimizado #1", custom_fields: {} };

  it("⭐ anonymized contact, option turned on, same font, new name and field: nothing comes back", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_ANONYMIZED, error: null }]);
    h.leituras.set("contacts", [{ data: { is_anonymized: true }, error: null }]);

    const response = await send({ ...SEND_WITH_DATA_NEW, stage: "Pagou" });

    expect(
      h.atualizarLead,
      "o reenvio devolveu o nome e os campos do titular a um card anonimizado",
    ).not.toHaveBeenCalled();
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
    expect(response.status).toBe(200);
  });

  it("⭐ I replied (the title does not change due to the design): the new field is also blocked", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_ANONYMIZED, error: null }]);
    h.leituras.set("contacts", [{ data: { is_anonymized: true }, error: null }]);

    await send({
      external_id: "ext-1",
      form: { form_name: "Diagnostics" },
      respondent: {
        answers: {
          "Qual é o seu nome?": "Joana",
          "Qual é o nome da sua empresa?": "Fazenda Boa Vista",
        },
      },
    });

    expect(
      h.atualizarLead,
      "no Respondi o título não conta como mudança, mas o campo do titular voltou ao card anonimizado",
    ).not.toHaveBeenCalled();
    expect(outcome()).toBe("duplicado");
  });

  it("NON-anonymized contact follows the usual rule: new data enters", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_ENABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: CARD_OF_SOURCE_1, error: null }]);
    h.leituras.set("contacts", [{ data: { is_anonymized: false }, error: null }]);

    await send(SEND_WITH_DATA_NEW);

    expect(h.atualizarLead).toHaveBeenCalledTimes(1);
    expect(outcome()).toBe("atualizado");
  });
});
