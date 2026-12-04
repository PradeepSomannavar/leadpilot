// @vitest-environment node
//

//





//



//




//



//

//












import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  registrar: vi.fn(async () => undefined),
  criarLead: vi.fn(async () => ({ id: "lead-novo" })),
  atualizarLead: vi.fn(async (..._args: unknown[]) => ({ id: "lead-aberto" })),
  moverLead: vi.fn(async (..._args: unknown[]) => ({ id: "lead-aberto" })),
  acharContato: vi.fn(async () => ({ id: "contato-1", name: "Joana" })),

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
    get(_target, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(next());
      return () => proxy;
    },
  });
  return proxy;
}

const ORG = "org-1";
const PIPELINE = "pipe-1";

const SOURCE_STAGE = "stage-1";

const CARD_STAGE = "stage-9";


const SOURCE_AHEAD = [
  { id: CARD_STAGE, name: "Em conversa", position: 1 },
  { id: SOURCE_STAGE, name: "Conta criada", position: 2 },
];

const SOURCE = {
  id: "fonte-1",
  name: "Formulário do site",
  organization_id: ORG,
  secret_encrypted: null,
  default_pipeline_id: PIPELINE,
  default_stage_id: SOURCE_STAGE,
  field_map: {},
  form_fields: [],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,

  update_existing_lead_on_capture: false,
  reuse_open_lead_on_capture: true,
};


const SOURCE_DISABLED = { ...SOURCE, reuse_open_lead_on_capture: false };

const OPEN_CARD = {
  id: "lead-aberto",
  contact_id: "contato-1",
  title: "Joana",
  custom_fields: { valor_pago: "100" },
  pipeline_id: PIPELINE,
  stage_id: CARD_STAGE,
};


const SENDING_WITHOUT_EXTERNAL_ID = {
  nome: "Joana",
  telefone: "+5532999990000",
  valor_pago: "250",
};

function outcome(): string | undefined {
  const calls = h.registrar.mock.calls as unknown as Array<[unknown, { outcome?: string }]>;
  return calls.at(-1)?.[1]?.outcome;
}


function rowOfCapture(): { leadId?: string; contactId?: string } | undefined {
  const calls = h.registrar.mock.calls as unknown as Array<
    [unknown, { leadId?: string; contactId?: string }]
  >;
  return calls.at(-1)?.[1];
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: chain, rpc: async () => ({ data: {}, error: null }) }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/captacao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  registrarCaptacao: h.registrar,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: h.criarLead,
  updateLeadHandler: h.atualizarLead,
  moveLeadHandler: h.moverLead,
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));


vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefoneComNome: h.acharContato,
}));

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

beforeEach(() => {
  h.registrar.mockClear();
  h.criarLead.mockClear();
  h.atualizarLead.mockClear();
  h.moverLead.mockClear();
  h.acharContato.mockClear();
  h.acharContato.mockResolvedValue({ id: "contato-1", name: "Joana" });
  h.leituras.clear();
});

describe("webhook capture reuses the contact's open card (#3101)", () => {
  it("⭐ CONTROL 1 — option DISABLED: matched contact with an open card still gets a NEW card", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE_DISABLED, error: null }]);
    h.leituras.set("crm_leads", [{ data: OPEN_CARD, error: null }]);

    const res = await send(SENDING_WITHOUT_EXTERNAL_ID);

    expect(
      h.atualizarLead,
      "com a opção desligada a captação reescreveu o card aberto do contato — quem nunca ligou a opção mudou de comportamento",
    ).not.toHaveBeenCalled();
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(h.criarLead, "a captação deixou de criar o card que sempre criou").toHaveBeenCalledTimes(1);
    expect(outcome()).toBe("criado");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { lead_id: "lead-novo" } });
  });

  it("⭐ CONTROL 2 — option ENABLED: UPDATES only changed fields and MOVES the open card instead of creating", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
    h.leituras.set("crm_leads", [{ data: OPEN_CARD, error: null }]);
    h.leituras.set("crm_stages", [{ data: SOURCE_AHEAD, error: null }]);

    const res = await send(SENDING_WITHOUT_EXTERNAL_ID);

    expect(
      h.criarLead,
      "o contato já tinha card aberto no mesmo funil e a captação abriu o SEGUNDO — é o defeito da issue",
    ).not.toHaveBeenCalled();
    expect(h.atualizarLead).toHaveBeenCalledTimes(1);


    expect(h.atualizarLead.mock.calls[0]?.[2]).toBe("lead-aberto");
    expect(h.atualizarLead.mock.calls[0]?.[3]).toEqual({ custom_fields: { valor_pago: "250" } });
    expect(h.moverLead, "o card aberto não andou para a etapa da fonte").toHaveBeenCalledTimes(1);
    expect(h.moverLead.mock.calls[0]?.[2]).toBe("lead-aberto");
    expect(h.moverLead.mock.calls[0]?.[3]).toEqual({ to_stage_id: SOURCE_STAGE });
    expect(outcome()).toBe("atualizado");
    expect(rowOfCapture()?.leadId).toBe("lead-aberto");
    expect(rowOfCapture()?.contactId).toBe("contato-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { lead_id: "lead-aberto" } });
  });

  it("open card ALREADY at the source stage: updates without moving", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
    h.leituras.set("crm_leads", [{ data: { ...OPEN_CARD, stage_id: SOURCE_STAGE }, error: null }]);

    await send(SENDING_WITHOUT_EXTERNAL_ID);

    expect(h.atualizarLead).toHaveBeenCalledTimes(1);
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("atualizado");
  });

  it("⭐ an open card at a LATER stage is not pulled back to the source stage", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
    h.leituras.set("crm_leads", [{ data: OPEN_CARD, error: null }]);
    h.leituras.set("crm_stages", [{ data: [
      { id: SOURCE_STAGE, name: "New", position: 1 },
      { id: CARD_STAGE, name: "Proposal", position: 9 },
    ], error: null }]);

    await send(SENDING_WITHOUT_EXTERNAL_ID);

    expect(h.moverLead, "o card voltou de 'Proposta' para 'Novo'").not.toHaveBeenCalled();
    expect(h.atualizarLead, "os campos novos deixaram de chegar ao card").toHaveBeenCalledTimes(1);
    expect(outcome()).toBe("atualizado");
  });

  it("⭐ Respondi: the card title (\"Company — Name\") is not rewritten as just the name", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
    h.leituras.set("crm_leads", [
      { data: { ...OPEN_CARD, title: "Fazenda Boa Vista — Joana", stage_id: SOURCE_STAGE }, error: null },
    ]);

    await send({
      form: { form_name: "Diagnostics" },
      respondent: {
        answers: {
          "Qual é o seu nome?": "Joana",
          "Qual é o melhor WhatsApp para falarmos sobre essa análise?": "+5532999990000",
          "Qual é o nome da sua empresa?": "Fazenda Boa Vista",
        },
      },
    });

    expect(h.criarLead).not.toHaveBeenCalled();
    const writes = h.atualizarLead.mock.calls.map((c) => c[3] as Record<string, unknown>);
    expect(
      writes.some((e) => "title" in e),
      "o envio do Respondi reescreveu o título do card para só o nome",
    ).toBe(false);
    expect(outcome()).toBe("recusado");
  });

  it("⭐ CONTROL 3 — option ENABLED but contact has NO open card in the pipeline: creates", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
    h.leituras.set("crm_leads", [{ data: null, error: null }]);

    const res = await send(SENDING_WITHOUT_EXTERNAL_ID);

    expect(
      h.criarLead,
      "o reuso virou 'não entra nada': o envio de um contato sem card aberto perdeu o lead",
    ).toHaveBeenCalledTimes(1);
    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(outcome()).toBe("criado");
    expect(res.status).toBe(200);
  });

  it("option applies only WITHOUT external_id: the open card is not even queried", async () => {


    h.leituras.set("webhook_sources", [{ data: { ...SOURCE, update_existing_lead_on_capture: true }, error: null }]);
    h.leituras.set("crm_leads", [
      { data: { ...OPEN_CARD, id: "lead-do-external-id", webhook_source_id: "fonte-1" }, error: null },
      { data: OPEN_CARD, error: null },
    ]);

    const res = await send({ ...SENDING_WITHOUT_EXTERNAL_ID, external_id: "ext-1" });

    expect(h.criarLead).not.toHaveBeenCalled();
    expect(h.moverLead, "o reuso mexeu na etapa de um envio que traz external_id").not.toHaveBeenCalled();
    expect(outcome()).toBe("atualizado");
    expect(rowOfCapture()?.leadId).toBe("lead-do-external-id");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { lead_id: "lead-do-external-id" } });
  });

  it("submission WITHOUT phone or email: nothing to reuse, the new card is still created", async () => {
    h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
    h.leituras.set("crm_leads", [{ data: OPEN_CARD, error: null }]);

    await send({ nome: "Joana", valor_pago: "250" });

    expect(h.acharContato).not.toHaveBeenCalled();
    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(h.criarLead).toHaveBeenCalledTimes(1);
  });
});
