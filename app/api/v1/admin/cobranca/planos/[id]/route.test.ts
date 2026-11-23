import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  escrita: vi.fn(),
  audit: vi.fn(),
  ligada: true,
  banco: undefined as unknown as BancoFalso,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/server", () => ({ mfaEmDivida: async () => false, loadAuthUser: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdminEscrita: h.escrita,
}));
vi.mock("@/lib/instalacao/modulos", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/instalacao/modulos")>()),
  moduloLigado: async (_db: unknown, moduleEnabled: string) => moduleEnabled === "cobranca" && h.ligada,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/requirePlatformAdmin";

import { PATCH } from "./route";

const ID = "cccccccc-0000-4000-8000-000000000001";
const CURRENT = { id: ID, nome: "Básico", preco_cents: 4990, intervalo: "mes", arquivado_em: null as string | null };
const request = (body: unknown, id = ID) => [
  new NextRequest(`http://localhost/api/v1/admin/cobranca/planos/${id}`, {
    method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }),
  { params: Promise.resolve({ id }) },
] as const;

let m: { atual: typeof CURRENT | null; assinantes: number; escrita: Resposta | null };
function responder(c: Cadeia): Resposta {
  if (c.tabela === "cobranca_assinaturas") return { count: m.assinantes };
  if (operacao(c) === "update") {
    return m.escrita ?? { data: { ...m.atual, ...(argumentos(c, "update")?.[0] as object) } };
  }
  return { data: m.atual };
}
const updates = () => h.banco.cadeias.filter((c) => operacao(c) === "update");
const queriedSubscribers = () => h.banco.cadeias.some((c) => c.tabela === "cobranca_assinaturas");

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.escrita.mockResolvedValue({ user: { id: h.ator }, platformAdmin: { user_id: h.ator, scope: "full", mfa_required: false } });
  m = { atual: { ...CURRENT }, assinantes: 0, escrita: null };
  h.banco = bancoFalso(responder);
});

describe("PATCH /api/v1/admin/cobranca/planos/[id]", () => {
  it("renaming does not query subscribers, saves who and when, and audits plano_salvo", async () => {
    const res = await PATCH(...request({ nome: "Essencial" }));
    expect(res.status).toBe(200);
    expect(queriedSubscribers()).toBe(false);
    const payload = argumentos(updates()[0]!, "update")?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({ nome: "Essencial", updated_by: h.ator });
    expect(typeof payload.updated_at).toBe("string");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.plano_salvo", resourceId: ID }));
  });

  it("changing price with a subscriber → 409 plano_com_assinantes; counts plano_id AND plano_agendado_id; nothing saved", async () => {
    m.assinantes = 2;
    const res = await PATCH(...request({ preco_cents: 5990 }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("plano_com_assinantes");
    const subscriberCount = h.banco.cadeias.find((c) => c.tabela === "cobranca_assinaturas")!;
    expect(argumentos(subscriberCount, "or")?.[0]).toBe(`plano_id.eq.${ID},plano_agendado_id.eq.${ID}`);
    expect(updates()).toEqual([]);
  });

  it("changing the interval is also blocked when there is a subscriber", async () => {
    m.assinantes = 1;
    expect((await PATCH(...request({ intervalo: "ano" }))).status).toBe(409);
    expect(updates()).toEqual([]);
  });

  it("changing the price with NO subscribers saves", async () => {
    expect((await PATCH(...request({ preco_cents: 5990 }))).status).toBe(200);
    expect(argumentos(updates()[0]!, "update")?.[0]).toMatchObject({ preco_cents: 5990 });
  });

  it("sending the SAME price does not count as a change", async () => {
    m.assinantes = 5;
    expect((await PATCH(...request({ preco_cents: 4990, nome: "Básico 2" }))).status).toBe(200);
    expect(queriedSubscribers()).toBe(false);
  });

  it("archiving saves arquivado_em and audits plano_arquivado", async () => {
    expect((await PATCH(...request({ arquivado: true }))).status).toBe(200);
    expect(typeof (argumentos(updates()[0]!, "update")?.[0] as Record<string, unknown>).arquivado_em).toBe("string");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.plano_arquivado" }));
  });

  it("unarchiving clears arquivado_em and audits plano_salvo", async () => {
    m.atual = { ...CURRENT, arquivado_em: "2026-09-01T00:00:00Z" };
    expect((await PATCH(...request({ arquivado: false }))).status).toBe(200);
    expect(argumentos(updates()[0]!, "update")?.[0]).toMatchObject({ arquivado_em: null });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.plano_salvo" }));
  });

  it("two sign-up plans → 409 state_conflict", async () => {
    m.escrita = { error: { code: "23505", message: "dup" } };
    const res = await PATCH(...request({ padrao_no_cadastro: true }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("state_conflict");
  });

  it("a non-UUID ID → 404 without touching the database (the ID goes into the .or filter)", async () => {
    expect((await PATCH(...request({ nome: "x" }, "1,plano_id.neq.0"))).status).toBe(404);
    expect(h.banco.cadeias).toEqual([]);
  });

  it("nonexistent plan → 404", async () => {
    m.atual = null;
    expect((await PATCH(...request({ nome: "x" }))).status).toBe(404);
    expect(updates()).toEqual([]);
  });

  it("empty body or unknown field → 400", async () => {
    expect((await PATCH(...request({}))).status).toBe(400);
    expect((await PATCH(...request({ moeda: "USD" }))).status).toBe(400);
    expect(updates()).toEqual([]);
  });

  it("setting disabled → 404; support_readonly → 403", async () => {
    h.ligada = false;
    expect((await PATCH(...request({ nome: "x" }))).status).toBe(404);
    h.ligada = true;
    h.escrita.mockRejectedValueOnce(new EscritaDePlatformAdminNegada("forbidden_scope", "read-only"));
    expect((await PATCH(...request({ nome: "x" }))).status).toBe(403);
    expect(updates()).toEqual([]);
  });
});
