// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => {
  const state = {
    pais: "PT",
    tipo: "redact",

    atualizacoes: [] as Array<Record<string, unknown>>,
  };

  function create() {
    return {
      from(table: string) {
        const answer = () => {
          if (table === "organizations") return { data: { country: state.pais }, error: null };
          if (table === "lgpd_requests") {
            return {
              data: {
                id: "pedido-1",
                organization_id: "org-1",
                request_type: state.tipo,
                status: "received",
                contact_id: "contato-1",
                external_customer_id: null,
                due_at: "2026-11-05T00:00:00.000Z",
                request_payload: { origem: "painel" },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        };
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          insert: () => chain,
          update: (payload: Record<string, unknown>) => {
            if (table === "lgpd_requests") state.atualizacoes.push(payload);
            return chain;
          },
          maybeSingle: async () => answer(),
          single: async () => ({ data: { id: "k1" }, error: null }),
          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
            Promise.resolve({ data: null, error: null }).then(res, rej),
        };
        return chain;
      },
      rpc: async () => ({ data: null, error: null }),
    };
  }

  return { estado: state, criar: create };
});

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "u1", email: "ana@loja.test", full_name: "Ana Lima", idioma: "pt-BR" },
    org: { orgId: "org-1", role: "admin" },
  })),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.criar() }));

import { POST } from "@/app/api/v1/lgpd/requests/[id]/approve/route";

async function approve(): Promise<Record<string, unknown>> {
  const req = new NextRequest("http://localhost/api/v1/lgpd/requests/pedido-1/approve", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "idempotency-key": "11111111-2222-4333-8444-555555555555",
      "x-forwarded-for": "203.0.113.7",
      "user-agent": "Mozilla/5.0",
    },
    body: JSON.stringify({ approved_reason: "pedido conferido com o titular" }),
  });
  const res = await POST(req, { params: Promise.resolve({ id: "pedido-1" }) });
  expect(res.status, await res.clone().text()).toBe(200);
  expect(h.estado.atualizacoes, "a rota não passou o pedido para processing").toHaveLength(1);
  const update = h.estado.atualizacoes[0]!;
  expect(update.status).toBe("processing");
  return update;
}

beforeEach(() => {
  h.estado.atualizacoes.length = 0;
});

describe("the approval route records who approved only when it becomes certified", () => {
  it("exclusion in Portugal: records evidence of the act, without the user-agent", async () => {
    h.estado.pais = "PT";
    h.estado.tipo = "redact";

    const update = await approve();

    const payload = update.request_payload as Record<string, unknown>;

    expect(payload.origem).toBe("painel");
    expect(payload.execucao).toMatchObject({
      origem: "aprovacao_manual",
      executor: { user_id: "u1", nome: "Ana Lima", email: "ana@loja.test" },
      em: expect.any(String),
    });
    expect(Object.prototype.hasOwnProperty.call(payload.execucao, "user_agent")).toBe(false);
  });

  it("exclusion in Brazil: does not record who approved or from which IP", async () => {
    h.estado.pais = "BR";
    h.estado.tipo = "redact";

    const update = await approve();

    expect(Object.prototype.hasOwnProperty.call(update, "request_payload")).toBe(false);
  });

  it("data request in Portugal: it never generates a certificate, so it doesn’t record it either", async () => {
    h.estado.pais = "PT";
    h.estado.tipo = "data_request";

    const update = await approve();

    expect(Object.prototype.hasOwnProperty.call(update, "request_payload")).toBe(false);
  });
});
