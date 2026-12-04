import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { enviarAvisoDeTeste } from "@/lib/escalacao/aviso-de-teste";
import { carregarModeloDoAviso } from "@/lib/escalacao/modelo-do-aviso";
import { lerEstadoDaTelaDeAviso } from "@/lib/escalacao/tela-do-aviso";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/escalacao/tela-do-aviso", () => ({ lerEstadoDaTelaDeAviso: vi.fn() }));
vi.mock("@/lib/escalacao/aviso-de-teste", () => ({ enviarAvisoDeTeste: vi.fn() }));
vi.mock("@/lib/escalacao/modelo-do-aviso", () => ({ carregarModeloDoAviso: vi.fn() }));
vi.mock("@/lib/escalacao/aviso-ao-suporte.handler", () => ({
  criarTransporteDoAviso: vi.fn(async () => ({})),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  createChannelPacing: vi.fn(async () => ({})),
}));

const { PUT } = await import("@/app/api/v1/ai/cases/alerta/route");
const { POST: TESTE } = await import("@/app/api/v1/ai/cases/alerta/teste/route");

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const CHANNEL = "33333333-3333-4333-8333-333333333333";
const TEMPLATE = "44444444-4444-4444-8444-444444444444";
const PHONE = "+5531900000001";

const BODY = { channel_session_id: CHANNEL, telefone: PHONE, rotulo: null, ligado: true, modelo_id: TEMPLATE };

function customer(opts: { rpcErro?: string; config?: Record<string, unknown> | null } = {}) {
  const rpc = vi.fn(async () =>
    opts.rpcErro ? { data: null, error: { message: opts.rpcErro } } : { data: {}, error: null },
  );
  const from = vi.fn(() => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) c[m] = () => c;
    c.maybeSingle = async () => ({ data: opts.config ?? null, error: null });
    return c;
  });
  vi.mocked(createClient).mockResolvedValue({ rpc, from } as never);
  return { rpc };
}

function put(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/cases/alerta", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
  vi.mocked(lerEstadoDaTelaDeAviso).mockResolvedValue({} as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, limit: 3, count: 1 } as never);
});

describe("PUT — the chosen model", () => {
  it("the model that serves goes to the RPC as `p_modelo`, and the audit records it", async () => {
    const { rpc } = customer();
    vi.mocked(carregarModeloDoAviso).mockResolvedValue({ ok: true, modelo: { id: TEMPLATE } } as never);
    const r = await PUT(put(BODY));
    expect(r.status).toBe(200);

    expect(carregarModeloDoAviso).toHaveBeenCalledWith(expect.anything(), {
      organizationId: ORG,
      channelSessionId: CHANNEL,
      modeloId: TEMPLATE,
    });
    expect(rpc).toHaveBeenCalledWith("fn_definir_aviso_de_caso", expect.objectContaining({ p_modelo: TEMPLATE }));
    const entry = vi.mocked(audit).mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(entry.metadata.modelo).toBe(TEMPLATE);
  });

  it("without template, RPC receives `null` — this is what clears the template of an old connection", async () => {
    const { rpc } = customer();
    await PUT(put({ ...BODY, modelo_id: null }));
    expect(carregarModeloDoAviso).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("fn_definir_aviso_de_caso", expect.objectContaining({ p_modelo: null }));
  });

  it("each reason for the rule becomes its own refusal, BEFORE the bank and without audit", async () => {
    const cases = [
      ["outra_conexao", 422, "aviso_modelo_invalido", "doesn't belong to the chosen connection"],
      ["inexistente", 422, "aviso_modelo_invalido", "no longer exists in this account"],
      ["nao_aprovado", 422, "aviso_modelo_invalido", "is not approved yet"],
      ["variaveis", 422, "aviso_modelo_invalido", "needs exactly one variable"],
      ["indeterminado", 503, "unavailable", "Try again in a moment"],
    ] as const;
    for (const [reason, status, code, phrase] of cases) {
      vi.clearAllMocks();
      vi.mocked(requireRole).mockResolvedValue({
        ok: true,
        user: { id: USER, idioma: "pt-BR" },
        org: { orgId: ORG, name: "Org", role: "admin" },
      } as never);
      const { rpc } = customer();
      vi.mocked(carregarModeloDoAviso).mockResolvedValue({ ok: false, motivo: reason } as never);
      const r = await PUT(put(BODY));
      const bodyLocal = (await r.json()) as { error: { code: string; message: string } };
      expect(r.status, reason).toBe(status);
      expect(bodyLocal.error.code, reason).toBe(code);
      expect(bodyLocal.error.message, reason).toContain(phrase);
      expect(rpc, reason).not.toHaveBeenCalled();
      expect(audit, reason).not.toHaveBeenCalled();
    }
  });

  it("the BANK's refusal (model from another organization or connection) has its own code", async () => {
    customer({ rpcErro: "erro: aviso_de_caso_modelo_invalido" });
    vi.mocked(carregarModeloDoAviso).mockResolvedValue({ ok: true, modelo: { id: TEMPLATE } } as never);
    const r = await PUT(put(BODY));
    expect(r.status).toBe(422);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("aviso_modelo_invalido");
  });

  it("model that is not uuid and does not reach the rule", async () => {
    const { rpc } = customer();
    const r = await PUT(put({ ...BODY, modelo_id: "aviso_da_equipe" }));
    expect(r.status).toBe(422);
    expect(carregarModeloDoAviso).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("POST /test — the SAVED model", () => {
  const req = () => new NextRequest("http://localhost/api/v1/ai/cases/alerta/teste", { method: "POST" });

  it("goes to the test, which proves the path of real warning", async () => {
    customer({ config: { channel_session_id: CHANNEL, telefone_destino: PHONE, modelo_id: TEMPLATE } });
    vi.mocked(enviarAvisoDeTeste).mockResolvedValue({ enviado: true, destinoMascarado: "••••0001", externalId: null });
    await TESTE(req());
    expect(vi.mocked(enviarAvisoDeTeste).mock.calls[0]![1]).toMatchObject({ channelSessionId: CHANNEL, modeloId: TEMPLATE });
  });
});
