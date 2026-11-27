import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ resolver: vi.fn(), processar: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/channels/entrada-da-instalacao", () => ({
  resolverEntradaDaInstalacao: h.resolver,
}));
vi.mock("../_entrada-do-canal", () => ({ processarEntradaDoCanal: h.processar }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, info: vi.fn(), error: h.error } }));

import { POST } from "./route";

const call = (body = '{"event":"message.received"}') =>
  POST(
    new Request("https://crm.test/api/v1/webhooks/canal-da-instalacao", {
      method: "POST",
      body: body,
      headers: { "x-qualquer": "1" },
    }) as never,
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.processar.mockResolvedValue(
    new Response(JSON.stringify({ data: { status: "ingested" } }), { status: 200 }),
  );
});

it("no registered webhook: 404, like an unknown token", async () => {
  h.resolver.mockResolvedValue({
    tipo: "recusa",
    status: 404,
    motivo: "sem_webhook_da_instalacao",
  });
  expect((await call()).status).toBe(404);
  expect(h.processar).not.toHaveBeenCalled();
});

it("assinatura recusada: 401 e uma linha no log", async () => {
  h.resolver.mockResolvedValue({ tipo: "recusa", status: 401, motivo: "bad_signature" });
  const r = await call();
  expect(r.status).toBe(401);
  expect(h.warn).toHaveBeenCalledTimes(1);
  expect(h.processar).not.toHaveBeenCalled();
});

it("an event from nobody: 200 ignored, so the provider does not redeliver forever", async () => {
  h.resolver.mockResolvedValue({ tipo: "ignorar", motivo: "conta_desconhecida" });
  const r = await call();
  expect(r.status).toBe(200);
  expect((await r.json()).data).toEqual({ status: "ignored", reason: "conta_desconhecida" });
  expect(h.processar).not.toHaveBeenCalled();
});

it("session found: the SAME processing as the per-token route, with the raw body and the installation's secret", async () => {
  const session = { id: "s-1", organization_id: "org-1", provider: "parceiro" };
  h.resolver.mockResolvedValue({ tipo: "sessao", sessao: session, secret: "segredo" });
  const body = '{"event":"message.received","account":{"id":"x"}}';
  const r = await call(body);
  expect(r.status).toBe(200);
  const [, entrada] = h.processar.mock.calls[0] ?? [];
  expect(entrada).toMatchObject({ sessao: session, rawBody: body, secret: "segredo" });
  expect((entrada as { headers: Headers }).headers.get("x-qualquer")).toBe("1");
});

it("failure reading the database: 500, which is when redelivery is what we want", async () => {
  h.resolver.mockRejectedValue(new Error("banco fora"));
  expect((await call()).status).toBe(500);
});

it("the 500 of a public route does not return the internal error detail — it goes only to the log", async () => {
  h.resolver.mockRejectedValue(new Error("relation channel_sessions: coluna interna xyz"));
  const r = await call();
  expect(r.status).toBe(500);
  expect(JSON.stringify(await r.json())).not.toContain("coluna interna xyz");
  expect(JSON.stringify(h.error.mock.calls)).toContain("coluna interna xyz");
});
