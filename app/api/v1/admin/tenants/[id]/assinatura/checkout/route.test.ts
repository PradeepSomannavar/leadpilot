import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, filtros, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  ator: "aaaaaaaa-0000-4000-8000-000000000001",
  escrita: vi.fn(),
  email: vi.fn(),
  ligada: true,
  provedor: "stripe" as string | null,
  ad: { lerSituacao: vi.fn(), garantirCliente: vi.fn(), iniciarAssinatura: vi.fn() },
  taxaOk: true,
  audit: vi.fn(),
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
vi.mock("@/lib/cobranca/emails", () => ({ emailDoAdminDaEmpresa: h.email }));
vi.mock("@/lib/cobranca/configuracao", () => ({ provedorDaInstalacao: async () => h.provedor }));
vi.mock("@/lib/cobranca/provedores", () => ({ adaptador: () => h.ad, modoDoProvedor: async () => "teste" }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: h.taxaOk }) }));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/requirePlatformAdmin";
import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";

import { POST } from "./route";

const TENANT = "bbbbbbbb-0000-4000-8000-000000000001";
const CNPJ = ["11", "222", "333", "0001", "81"].join("");
const EM_TESTE = {
  plano_id: "plano-a", estado: "trial", trial_ate: "2026-10-20T00:00:00.000Z", provedor: null, provedor_cliente_id: null,
  checkout_url: null, checkout_expira_em: null,
};
const EXEMPT_MESSAGE = "This company is exempt: assign a plan before generating the link.";

let m: { linha: Record<string, unknown> | null; reservaOk: boolean };
function responder(c: Cadeia): Resposta {
  if (c.tabela === "organizations") return { data: { legal_name: "Loja Legal Ltda", display_name: "Store" } };
  if (c.tabela === "cobranca_planos") return { data: { id: "plano-a", nome: "Essencial", preco_cents: 4990, intervalo: "mes" } };
  if (operacao(c) === "select") return { data: m.linha };
  if (filtros(c).some((f) => f[0] === "or")) return m.reservaOk ? { data: { organization_id: TENANT } } : { data: null };
  return { data: { organization_id: TENANT } };
}

const ctx = (id = TENANT) => ({ params: Promise.resolve({ id }) });
const makeRequest = (responseBody: Record<string, unknown> = {}, id = TENANT, idempotencyKey = "3f1c2d4e-0000-4000-8000-000000000001") =>
  POST(
    new NextRequest(`http://localhost/api/v1/admin/tenants/${id}/assinatura/checkout`, {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey, "content-type": "application/json" },
      body: JSON.stringify(responseBody),
    }),
    ctx(id),
  );
const subscriptionQuery = () => h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas");
const updates = () => subscriptionQuery().filter((c) => operacao(c) === "update").map((c) => argumentos(c, "update")?.[0] as Record<string, unknown>);
const errorResponse = async (res: Response) => ((await res.json()) as { error: { code: string; message: string; details?: unknown } }).error;

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.provedor = "stripe";
  h.taxaOk = true;
  m = { linha: { ...EM_TESTE }, reservaOk: true };
  h.banco = bancoFalso(responder);
  h.escrita.mockResolvedValue({
    user: { id: h.ator, email: "dono@instalacao.com" },
    platformAdmin: { user_id: h.ator, scope: "full", mfa_required: false },
  });
  h.email.mockResolvedValue("ana@loja.com");
  h.ad.garantirCliente.mockResolvedValue("cus_novo");
  h.ad.iniciarAssinatura.mockResolvedValue({ url: "https://checkout.stripe.com/c/pay/cs_1", expiraEm: new Date("2026-10-11T12:00:00Z"), assinaturaRef: null });
});

describe("POST /admin/tenants/[id]/assinatura/checkout — generate payment link (D-15)", () => {
  it("⭐ gets the organization from the path: all cobranca_assinaturas queries filter by organization_id; an organization_id in the body returns 400", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockResolvedValue("cus_asaas_1");
    h.ad.iniciarAssinatura.mockResolvedValue({ url: "https://sandbox.asaas.com/i/pay_1", expiraEm: null, assinaturaRef: "sub_asaas_1" });
    const res = await makeRequest({ documento: CNPJ });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ url: "https://sandbox.asaas.com/i/pay_1" });
    // Read, reservation, Asaas customer, and phase 3.
    expect(subscriptionQuery()).toHaveLength(4);
    for (const c of subscriptionQuery()) expect(filtros(c)).toContainEqual(["eq", "organization_id", TENANT]);
    const org = h.banco.cadeias.find((c) => c.tabela === "organizations")!;
    expect(filtros(org)).toEqual([["eq", "id", TENANT]]);
    expect(h.email).toHaveBeenCalledWith(h.banco.cliente, TENANT);

    h.banco = bancoFalso(responder);
    const intruso = await makeRequest({ organization_id: "cccccccc-0000-4000-8000-000000000001" });
    expect(intruso.status).toBe(400);
    expect((await errorResponse(intruso)).code).toBe("validation_failed");
    expect(h.banco.cadeias).toEqual([]);
  });

  it("⭐ garantirCliente receives the company admin's email, never the owner's, and the unformatted tax ID", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockResolvedValue("cus_asaas_1");
    expect((await makeRequest({ documento: "11.222.333/0001-81" })).status).toBe(200);
    expect(h.ad.garantirCliente).toHaveBeenCalledWith({ id: TENANT, nome: "Loja Legal Ltda", email: "ana@loja.com", documento: CNPJ });
    expect(JSON.stringify(h.ad.garantirCliente.mock.calls)).not.toContain("dono@instalacao.com");
    const requestBody = h.ad.iniciarAssinatura.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(String(requestBody.urlDeVolta)).toMatch(/\/cobranca\/volta\?para=painel$/);
  });

  it("⭐ audits with actingAsPlatformAdmin and bypassedRls; excludes the tax ID from the audit and every update", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockResolvedValue("cus_asaas_1");
    expect((await makeRequest({ documento: CNPJ })).status).toBe(200);
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.checkout_iniciado",
      actorUserId: h.ator,
      actingAsPlatformAdmin: true,
      bypassedRls: true,
      organizationId: TENANT,
      metadata: { provedor: "asaas", modo: "teste", plano_id: "plano-a" },
    }));
    expect(JSON.stringify(h.audit.mock.calls)).not.toContain(CNPJ);
    expect(JSON.stringify(updates())).not.toContain(CNPJ);
  });

  it("⭐ an open invoice at the provider returns 200 with the link, skips iniciarAssinatura, and releases the reservation", async () => {
    m.linha = { ...EM_TESTE, provedor: "stripe", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 1, linkDePagamento: "https://invoice.stripe.com/i/x" });
    const res = await makeRequest();
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ url: "https://invoice.stripe.com/i/x" });
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("a valid link returns 200 with the same link, without calling the provider or auditing", async () => {
    m.linha = { ...EM_TESTE, checkout_url: "https://checkout.stripe.com/c/pay/cs_0", checkout_expira_em: new Date(Date.now() + 3_600_000).toISOString() };
    const res = await makeRequest();
    expect((await res.json()).data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_0" });
    expect(h.ad.lerSituacao).not.toHaveBeenCalled();
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
    expect(updates()).toEqual([]);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("no payable invoice: 409 sem_link_de_pagamento with an owner-facing message", async () => {
    m.linha = { ...EM_TESTE, estado: "em_atraso", provedor: "stripe", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 1, linkDePagamento: null });
    const res = await makeRequest();
    expect(res.status).toBe(409);
    expect(await errorResponse(res)).toEqual({
      code: "sem_link_de_pagamento",
      message: "The company already has a subscription, but there's no open charge right now. It needs to update the card in Plan and billing.",
    });
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });

  it("tax ID: wrong digit returns 422 without subscription queries; Asaas without a customer or tax ID returns 422; Stripe without a tax ID returns 200", async () => {
    h.provedor = "asaas";
    const invalidDocument = await makeRequest({ documento: CNPJ.slice(0, 13) + "2" });
    expect(invalidDocument.status).toBe(422);
    expect((await errorResponse(invalidDocument)).code).toBe("documento_invalido");
    expect(subscriptionQuery()).toEqual([]);

    const missingDocument = await makeRequest();
    expect(missingDocument.status).toBe(422);
    expect((await errorResponse(missingDocument)).code).toBe("documento_obrigatorio");
    expect(updates()).toEqual([]);

    h.provedor = "stripe";
    expect((await makeRequest()).status).toBe(200);
    expect(h.ad.garantirCliente).toHaveBeenCalledWith(expect.objectContaining({ documento: null }));
  });

  it("no admin email: 409 empresa_sem_email without updates only when creating a customer; an existing customer can proceed", async () => {
    h.email.mockResolvedValue(null);
    const res = await makeRequest();
    expect(res.status).toBe(409);
    expect((await errorResponse(res)).code).toBe("empresa_sem_email");
    expect(updates()).toEqual([]);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();

    m.linha = { ...EM_TESTE, estado: "cancelada", provedor: "stripe", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 0, linkDePagamento: null });
    expect((await makeRequest()).status).toBe(200);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
    expect(h.ad.iniciarAssinatura).toHaveBeenCalledWith(expect.objectContaining({ clienteRef: "cus_1" }));
  });

  it("failed admin read: 500 without touching the subscription", async () => {
    h.email.mockRejectedValue(new Error("admins ilegíveis (57014)"));
    const res = await makeRequest();
    expect(res.status).toBe(500);
    expect((await errorResponse(res)).code).toBe("internal_error");
    expect(subscriptionQuery()).toEqual([]);
  });

  it("invalid_cpfCnpj → 422 documento_recusado; transient failure → 503; both release the reservation", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockRejectedValue(new ErroDoProvedor(400, "invalid_cpfCnpj", false));
    const rejected = await makeRequest({ documento: CNPJ });
    expect(rejected.status).toBe(422);
    expect((await errorResponse(rejected)).code).toBe("documento_recusado");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });

    h.banco = bancoFalso(responder);
    h.provedor = "stripe";
    h.ad.garantirCliente.mockResolvedValue("cus_novo");
    h.ad.iniciarAssinatura.mockRejectedValue(new ErroDoProvedor(503, "api_error", true));
    const fora = await makeRequest();
    expect(fora.status).toBe(503);
    expect((await errorResponse(fora)).code).toBe("provedor_indisponivel");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });

  it("provider rejection (revoked key): 502 addresses the owner rather than telling them to contact the administrator", async () => {
    h.ad.iniciarAssinatura.mockRejectedValue(new ErroDoProvedor(401, "unauthorized", false, true));
    const res = await makeRequest();
    expect(res.status).toBe(502);
    expect(await errorResponse(res)).toEqual({
      code: "provedor_recusou",
      message: "The payment provider rejected the request. Check the key in Billing › Connection and try again; the reason appears in the provider's dashboard.",
    });
  });

  it("rate limit → 429 with Retry-After 60 and no reservation", async () => {
    h.taxaOk = false;
    const res = await makeRequest();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect((await errorResponse(res)).code).toBe("rate_limited");
    expect(updates()).toEqual([]);
  });

  it("no connected provider: 409 with an owner-facing message", async () => {
    h.provedor = null;
    const res = await makeRequest();
    expect(await errorResponse(res)).toEqual({
      code: "provedor_nao_conectado",
      message: "Connect the payment provider in Billing › Connection before generating the link.",
    });
  });
});

describe.each([
  ["módulo desligado", () => { h.ligada = false; }, TENANT, 404, "not_found"],
  ["id que não é UUID", () => {}, "x", 404, "not_found"],
  ["support_readonly", () => { h.escrita.mockRejectedValueOnce(new EscritaDePlatformAdminNegada("forbidden_scope", "read-only")); }, TENANT, 403, "forbidden_scope"],
  ["dívida de MFA", () => { h.escrita.mockRejectedValueOnce(new EscritaDePlatformAdminNegada("mfa_required", "prove o fator")); }, TENANT, 403, "mfa_required"],
] as const)("portão: %s", (_case, preparar, id, status, codigo) => {
  it(`${status} ${codigo}, without database queries or provider calls`, async () => {
    preparar();
    const res = await makeRequest({}, id);
    expect(res.status).toBe(status);
    expect((await errorResponse(res)).code).toBe(codigo);
    expect(h.banco.cadeias).toEqual([]);
    expect(h.email).not.toHaveBeenCalled();
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });
});

describe("checks after identity verification", () => {
  it("exempt company: 404 with an owner-facing message; reads the subscription without writing", async () => {
    m.linha = null;
    const res = await makeRequest();
    expect(res.status).toBe(404);
    expect(await errorResponse(res)).toEqual({ code: "not_found", message: EXEMPT_MESSAGE });
    expect(subscriptionQuery().map(operacao)).toEqual(["select"]);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });

  it("non-UUID Idempotency-Key: 400 without database queries", async () => {
    const res = await makeRequest({}, TENANT, "nao-e-uuid");
    expect(res.status).toBe(400);
    expect((await errorResponse(res)).code).toBe("validation_error");
    expect(h.banco.cadeias).toEqual([]);
  });
});
