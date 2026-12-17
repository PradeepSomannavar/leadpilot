import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  registrar: vi.fn(async () => undefined),
  criarLead: vi.fn(),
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

const SOURCE = {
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


const CARD = {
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
  { id: "stage-3", name: "Primeiro talhão", position: 3 },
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

import { ApiError } from "@/lib/api/types";
import { POST } from "@/app/api/v1/webhooks/in/[token]/route";

const TOKEN = "token-da-fonte-0001";

async function send(body: Record<string, unknown>): Promise<Response | Error> {
  const req = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ token: TOKEN }) }).catch((e: Error) => e);
}


function patchSent(): Record<string, unknown> | undefined {
  return h.atualizarLead.mock.calls[0]?.[3] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  h.registrar.mockClear();
  h.criarLead.mockReset();
  h.atualizarLead.mockClear();
  h.moverLead.mockClear();
  h.leituras.clear();
  h.leituras.set("webhook_sources", [{ data: SOURCE, error: null }]);
  h.leituras.set("crm_stages", [{ data: STAGES, error: null }]);
});

describe("external_id that already exists with DIFFERENT data (#2316)", () => {
  beforeEach(() => {
    h.leituras.set("crm_leads", [{ data: CARD, error: null }]);
  });

  it("⭐ the card is updated with the new field, and the outcome is updated", async () => {


    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "250",
      area_ha: "2",
    });

    expect(h.criarLead, "card novo para alguém que já tem card").not.toHaveBeenCalled();
    expect(patchSent()).toEqual({ custom_fields: { valor_pago: "250" } });
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "atualizado", leadId: "lead-1", contactId: "contato-1" }),
    );
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(200);
    expect(await (response as Response).json()).toEqual({ data: { lead_id: "lead-1" } });
  });

  it("external_id and stage NEVER saw a custom field on the card", async () => {
    await send({
      external_id: "ext-1",
      stage: "Primeiro talhão",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "250",
    });

    const fields = (patchSent()?.custom_fields ?? {}) as Record<string, unknown>;
    expect(Object.keys(fields)).not.toContain("external_id");
    expect(Object.keys(fields)).not.toContain("stage");
  });

  it("the sending requires a FURTHER step: the card progresses and the outcome is updated", async () => {
    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      stage: "Primeiro talhão",
    });

    expect(h.moverLead).toHaveBeenCalledWith(expect.anything(), expect.anything(), "lead-1", {
      to_stage_id: "stage-3",
    });
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "atualizado", leadId: "lead-1", contactId: "contato-1" }),
    );
    expect((response as Response).status).toBe(200);
  });

  it("step requested BACK does not pull the card: the sending becomes a common resending", async () => {
    h.leituras.set("crm_leads", [{ data: { ...CARD, stage_id: "stage-3" }, error: null }]);

    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      stage: "Sign-up",
    });

    expect(h.moverLead, "webhook não anda para trás").not.toHaveBeenCalled();
    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "duplicado", leadId: "lead-1" }),
    );
    expect((response as Response).status).toBe(200);
  });

  it("requested step that does not exist in the funnel: the rest of the send updates, without moving", async () => {
    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "250",
      stage: "Etapa que ninguém cadastrou",
    });

    expect(h.moverLead).not.toHaveBeenCalled();
    expect(patchSent()).toEqual({ custom_fields: { valor_pago: "250" } });
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "atualizado" }),
    );
    expect((response as Response).status).toBe(200);
  });

  it("the card could not be updated (handler refused): the sending DOES NOT become a retry loop", async () => {
    h.atualizarLead.mockRejectedValueOnce(
      new ApiError(422, "required_fields_missing", undefined, "req-1"),
    );

    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "250",
    });

    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(200);
    expect(await (response as Response).json()).toEqual({ data: { lead_id: "lead-1" } });
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "atualizado", leadId: "lead-1" }),
    );
  });
});

describe("external_id that already exists with IDENTICAL payload (#2316)", () => {
  beforeEach(() => {
    h.leituras.set("crm_leads", [{ data: CARD, error: null }]);
  });

  it("⭐ nothing changes: no writing, 200 with the existing lead and duplicate outcome", async () => {
    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "100",
      area_ha: "2",
    });

    expect(h.atualizarLead, "reenvio idêntico escreveu no card").not.toHaveBeenCalled();
    expect(h.moverLead).not.toHaveBeenCalled();
    expect(h.criarLead).not.toHaveBeenCalled();
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "duplicado", leadId: "lead-1", contactId: "contato-1" }),
    );
    expect((response as Response).status).toBe(200);
    expect(await (response as Response).json()).toEqual({ data: { lead_id: "lead-1" } });
  });

  it("same value with another type (100 written, '100' resent) is the SAME data", async () => {
    h.leituras.set("crm_leads", [
      { data: { ...CARD, custom_fields: { valor_pago: 100 } }, error: null },
    ]);

    await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "100",
    });

    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "duplicado" }),
    );
  });
});

describe("retry race: unique index drops second INSERT (#2316)", () => {
  it("⭐ the winner passes by the SAME ruler: new data updates, outcome updated", async () => {
    h.leituras.set("crm_leads", [

      { data: null, error: null },

      { data: { ...CARD, custom_fields: { valor_pago: "100" } }, error: null },
    ]);
    h.criarLead.mockRejectedValue(
      new ApiError(
        409,
        "unique_violation",
        undefined,
        "req-1",
        'duplicate key value violates constraint "uniq_crm_leads_org_source_external"',
      ),
    );

    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "300",
    });

    expect(patchSent()).toEqual({ custom_fields: { valor_pago: "300" } });
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),


      expect.objectContaining({ outcome: "atualizado", leadId: "lead-1" }),
    );
    expect((response as Response).status).toBe(200);
    expect(await (response as Response).json()).toEqual({ data: { lead_id: "lead-1" } });
  });

  it("race with IDENTICAL payload remains idempotent", async () => {
    h.leituras.set("crm_leads", [
      { data: CARD, error: null },
      { data: CARD, error: null },
    ]);
    h.criarLead.mockRejectedValue(
      new ApiError(
        409,
        "unique_violation",
        undefined,
        "req-1",
        'duplicate key value violates constraint "uniq_crm_leads_org_source_external"',
      ),
    );

    const response = await send({
      external_id: "ext-1",
      nome: "Joana",
      telefone: "+5511999990000",
      valor_pago: "100",
      area_ha: "2",
    });

    expect(h.atualizarLead).not.toHaveBeenCalled();
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "duplicado", leadId: "lead-1" }),
    );
    expect((response as Response).status).toBe(200);
  });
});
