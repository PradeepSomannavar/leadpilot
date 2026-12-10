import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  segredo: null as string | null,
  inseridos: [] as string[],
  decrypt: vi.fn(),
  audit: vi.fn(async () => undefined),
  registrar: vi.fn(async () => undefined),
  criarLead: vi.fn(),
}));

const SOURCE = {
  id: "fonte-1",
  name: "Formulário do site",
  organization_id: "org-1",
  secret_encrypted: "\\xc30d0407",
  default_pipeline_id: "pipe-1",
  default_stage_id: "stage-1",
  field_map: {},
  redirect_to: null,
  is_active: true,
};


function chain(table: string): unknown {
  const result = { data: table === "webhook_sources" ? SOURCE : null, error: null };
  const proxy: unknown = new Proxy(() => undefined, {
    get(target, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(result);
      if (prop === "insert") {
        return () => {
          h.inseridos.push(table);
          return proxy;
        };
      }
      return () => proxy;
    },
  });
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: h.decrypt }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/webhooks/lead-capture", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordLeadCapture: h.registrar,
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: h.criarLead }));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));

import { logger } from "@/lib/logger";
import { POST } from "@/app/api/v1/webhooks/in/[token]/route";

const TOKEN = "token-da-fonte-0001";
const SECRET = "segredo-da-fonte-com-tamanho-real";
const BODY = JSON.stringify({ nome: "Dora", email: "dora@example.com" });

async function send(signature?: string): Promise<Response | Error> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature) headers["x-deskcomm-signature"] = signature;
  const req = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, { method: "POST", body: BODY, headers });
  return POST(req, { params: Promise.resolve({ token: TOKEN }) }).catch((e: Error) => e);
}

const sign = (secret: string) => createHmac("sha256", secret).update(BODY).digest("hex");

beforeEach(() => {
  h.inseridos.length = 0;
  h.decrypt.mockReset().mockImplementation(async () => h.segredo);
  h.audit.mockClear();
  h.registrar.mockClear();
  h.criarLead.mockReset().mockRejectedValue(new Error("passou do portão"));
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

describe("font secret that this installation cannot read", () => {
  for (const [caseValue, signature] of [
    ["sem assinatura", undefined],
    ["com uma assinatura qualquer", sign(SECRET)],
  ] as const) {
    it(`refusal ${caseValue}: 401, no lead, reason on screen and warning in the log`, async () => {
      h.segredo = null;
      const response = await send(signature);

      expect(h.criarLead, "lead criado sem assinatura conferida").not.toHaveBeenCalled();
      expect(h.inseridos, "a requisição passou do portão de assinatura").not.toContain("webhook_events_log");
      expect(response).toBeInstanceOf(Response);
      expect((response as Response).status).toBe(401);
      expect(h.registrar).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ outcome: "recusado", rejectReason: "assinatura_indecifravel" }),
      );
      expect(h.audit).toHaveBeenCalledWith(
        expect.objectContaining({ action: "webhook.inbound_invalid_signature", metadata: { reason: "assinatura_indecifravel" } }),
      );
      expect(logger.error).toHaveBeenCalled();
    });
  }
});

describe("controls: with the readable secret the gate separates right from wrong", () => {
  it("wrong signature continues `assinatura_invalida`", async () => {
    h.segredo = SECRET;
    const response = await send(sign("outro-segredo-qualquer-de-mesmo-porte"));
    expect((response as Response).status).toBe(401);
    expect(h.registrar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ rejectReason: "assinatura_invalida" }),
    );
  });

  it("right signature passes the gate", async () => {
    h.segredo = SECRET;
    await send(sign(SECRET));
    expect(h.inseridos).toContain("webhook_events_log");
    expect(h.registrar).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "recusado", rejectReason: expect.stringMatching(/^assinatura_/) }),
    );
  });
});
