import { beforeEach, expect, it, vi } from "vitest";

import type * as ConexaoUmClique from "@/lib/channels/one-click-connection";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  mfa: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  limit: vi.fn(),
  iniciar: vi.fn(),
  concluir: vi.fn(),
  baseConfigurada: "https://crm.exemplo.com" as string | undefined,
  provedor: "https://provedor.exemplo.com/api",
}));
vi.mock("@/lib/env", async (original) => {
  const { env: real } = await original<{ env: Record<string, unknown> }>();
  return {
    env: new Proxy(real, {
      get: (target, key) => (key === "NEXT_PUBLIC_APP_URL" ? h.baseConfigurada : target[key as string]),
    }),
  };
});
vi.mock("@/lib/channels/connect", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  partnerEndpoint: () => h.provedor,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstanding: h.mfa }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.support }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: h.limit }));
vi.mock("@/lib/branding/exit", () => ({
  outputBranding: async () => ({ nome: "Branding", accent: "#206ce8" }),
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/one-click-connection", async (original) => ({
  ...(await original<typeof ConexaoUmClique>()),
  startOneClickConnection: h.iniciar,
  completeOneClickConnection: h.concluir,
}));

import { OneClickConnectionError } from "@/lib/channels/one-click-connection";

import { POST } from "./route";

const callRequest = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://crm.test/api/v1/channels/partner/um-clique", {
      method: "POST",
      body: JSON.stringify(body),
      headers: headers,
    }) as never,
  );

const completed = {
  channelSessionId: "sessao-1",
  phoneNumber: "+5511987650000",
  displayName: "Store",
  webhookRegistrado: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.baseConfigurada = "https://crm.exemplo.com";
  h.provedor = "https://provedor.exemplo.com/api";
  h.role.mockResolvedValue({
    ok: true,
    org: { orgId: "org-1", name: "Store" },
    user: { id: "admin-1", idioma: "es" },
  });
  h.mfa.mockResolvedValue(false);
  h.support.mockResolvedValue(null);
  h.limit.mockResolvedValue({ allowed: true });
  h.iniciar.mockResolvedValue({ tipo: "pagina", url: "https://provedor.test/cadastro" });
  h.concluir.mockResolvedValue(completed);
});

it("non-owners are blocked", async () => {
  const denied = new Response(null, { status: 403 });
  h.role.mockResolvedValue({ ok: false, response: denied });
  expect((await callRequest({ acao: "iniciar", coexistencia: true })).status).toBe(403);
  expect(h.iniciar).not.toHaveBeenCalled();
});

it("pending two-step verification blocks everything first", async () => {
  h.mfa.mockResolvedValue(true);
  const r = await callRequest({ acao: "iniciar", coexistencia: true });
  expect(r.status).toBe(403);
  expect((await r.json()).error.code).toBe("mfa_required");
  expect(h.iniciar).not.toHaveBeenCalled();
});

it("too many attempts: 429 with Retry-After", async () => {
  h.limit.mockResolvedValue({ allowed: false });
  const r = await callRequest({ acao: "iniciar", coexistencia: true });
  expect(r.status).toBe(429);
  expect(r.headers.get("retry-after")).toBe("60");
});

it("body in the wrong format: 400, without calling the flow", async () => {
  expect((await callRequest({ acao: "iniciar" })).status).toBe(400);
  expect(
    (await callRequest({ acao: "concluir", estado: "x".repeat(30), erro: "<script>" })).status,
  ).toBe(400);
  expect(h.iniciar).not.toHaveBeenCalled();
  expect(h.concluir).not.toHaveBeenCalled();
});

it("start returns the page and passes the SESSION organization, never the body's", async () => {
  const r = await callRequest({ acao: "iniciar", coexistencia: false });
  expect(r.status).toBe(200);
  expect((await r.json()).data).toEqual({ url: "https://provedor.test/cadastro" });
  const [, ctx, options] = h.iniciar.mock.calls[0] ?? [];
  expect(ctx).toMatchObject({
    organizationId: "org-1",
    organizationNome: "Store",
    userId: "admin-1",
    idioma: "es",
  });
  expect(options).toEqual({ coexistencia: false, marca: "Branding", cor: "#206ce8" });
  expect(h.audit).not.toHaveBeenCalled();
});

it("complete saves and audits the connection", async () => {
  const r = await callRequest({
    acao: "concluir",
    estado: "e".repeat(30),
    account_id: "b".repeat(24),
    profile_id: "a".repeat(24),
  });
  expect(r.status).toBe(200);
  expect((await r.json()).data).toMatchObject({
    connected: true,
    channel_session_id: "sessao-1",
    webhook_automatico: true,
  });
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "channel.connected",
      organizationId: "org-1",
      resourceId: "sessao-1",
      metadata: expect.objectContaining({ modo: "um_clique", webhook: "registrado" }),
    }),
  );
});

it("flow refusal returns the status and translated message", async () => {
  h.concluir.mockRejectedValue(
    new OneClickConnectionError("The connection was canceled in the Meta window.", 422),
  );
  const r = await callRequest({
    acao: "concluir",
    estado: "e".repeat(30),
    erro: "connection_cancelled",
  });
  expect(r.status).toBe(422);
  expect((await r.json()).error.message).toBe("The connection was canceled in the Meta window.");
  expect(h.audit).not.toHaveBeenCalled();
});

it("plan limit rejected by the database becomes plan_limit_reached", async () => {
  h.concluir.mockRejectedValue(new Error("limite_do_plano:canais:1"));
  const r = await callRequest({
    acao: "concluir",
    estado: "e".repeat(30),
    account_id: "b".repeat(24),
    profile_id: "a".repeat(24),
  });
  expect(r.status).toBe(409);
  expect((await r.json()).error.code).toBe("plan_limit_reached");
});

it("unexpected provider failure: 502 without leaking the detail", async () => {
  h.iniciar.mockRejectedValue(new Error("HTTP 500 com corpo interno"));
  const r = await callRequest({ acao: "iniciar", coexistencia: true });
  expect(r.status).toBe(502);
  expect(JSON.stringify(await r.json())).not.toContain("corpo interno");
});

const FORJADO = { origin: "https://outro-lugar.example", host: "outro-lugar.example" };

it("the single webhook address comes from configuration, never from the requester's Origin", async () => {
  const r = await callRequest({ acao: "iniciar", coexistencia: true }, FORJADO);
  expect(r.status).toBe(200);
  const [, ctx] = h.iniciar.mock.calls[0] ?? [];
  expect(ctx).toMatchObject({ publicBase: "https://crm.exemplo.com" });
});

it.each([
  ["ausente", undefined],
  ["o placeholder da imagem genérica", "https://placeholder.invalid"],
  ["a própria máquina", "http://localhost:3000"],
  ["a própria máquina por IP", "http://127.0.0.1:3000"],
])("configured base %s: refuses without contacting the provider, even with Origin", async (_r, base) => {
  h.baseConfigurada = base;
  for (const body of [
    { acao: "iniciar", coexistencia: true },
    { acao: "concluir", estado: "e".repeat(30), account_id: "b".repeat(24), profile_id: "a".repeat(24) },
  ]) {
    const r = await callRequest(body, FORJADO);
    expect(r.status).toBe(503);
    expect((await r.json()).error.code).toBe("base_publica_nao_configurada");
  }
  expect(h.iniciar).not.toHaveBeenCalled();
  expect(h.concluir).not.toHaveBeenCalled();
});

it("localhost is valid when the provider is there too (the double used in screen proofs)", async () => {
  h.baseConfigurada = "http://localhost:3000/";
  h.provedor = "http://127.0.0.1:3996";
  const r = await callRequest({ acao: "iniciar", coexistencia: true }, FORJADO);
  expect(r.status).toBe(200);
  const [, ctx] = h.iniciar.mock.calls[0] ?? [];
  expect(ctx).toMatchObject({ publicBase: "http://localhost:3000" });
});
