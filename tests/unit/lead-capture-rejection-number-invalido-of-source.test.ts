import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  registrar: vi.fn(async () => undefined),
  criarLead: vi.fn(),
}));

const SOURCE = {
  id: "fonte-1",
  name: "Formulário do site",
  organization_id: "org-1",
  secret_encrypted: null,
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-1",
  field_map: {},
  form_fields: [
    { key: "quantidade", label: "Quantity", type: "number", required: false },
    { key: "faturamento", label: "Revenue", type: "currency", required: false },
  ],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,
};


function chain(table: string): unknown {
  const result = { data: table === "webhook_sources" ? SOURCE : null, error: null };
  const proxy: unknown = new Proxy(() => undefined, {
    get(target, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(result);
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhooks/lead-capture", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordLeadCapture: h.registrar,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: h.criarLead }));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));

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

beforeEach(() => {
  h.registrar.mockClear();
  h.criarLead.mockReset().mockRejectedValue(new Error("chegou à criação do negócio"));
});

describe("numeric question configured in form source", () => {
  it("response that is not a number: 422, no business and the reason on the screen", async () => {
    const response = await send({ nome: "Dora", telefone: "+5511999990000", quantidade: "12x" });

    expect(h.criarLead, "negócio criado com número inválido").not.toHaveBeenCalled();
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(422);
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "recusado", rejectReason: "campo_numerico_invalido" }),
    );
  });

  it("control: valid BRL number and currency arrive at the business already converted", async () => {
    await send({ nome: "Dora", telefone: "+5511999990000", quantidade: "3", faturamento: "R$ 1.250,00" });

    expect(h.registrar).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rejectReason: "campo_numerico_invalido" }),
    );
    expect(h.criarLead).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        custom_fields: expect.objectContaining({ quantidade: 3, faturamento: 1250 }),
      }),
      expect.anything(),
    );
  });
});
