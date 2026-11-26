import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as RequestIdLogado from "@/lib/log/request-id-logado";
import { argumentos, bancoFalso, filtros, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  papel: vi.fn(),
  ligada: true,
  provedor: "stripe" as string | null,
  ad: { lerSituacao: vi.fn(), garantirCliente: vi.fn(), iniciarAssinatura: vi.fn(), lerPagamentoProporcional: vi.fn(), expirarSessao: vi.fn() },
  emailDoAdmin: vi.fn(),
  taxaOk: true,
  audit: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  intencao: vi.fn(),
  banco: undefined as unknown as BancoFalso,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.papel }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => h.ligada }));
vi.mock("@/lib/cobranca/configuracao", () => ({ provedorDaInstalacao: async () => h.provedor }));
vi.mock("@/lib/cobranca/provedores", () => ({ adaptador: () => h.ad, modoDoProvedor: async () => "teste" }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
// The double records the requestId like the real logger does (lib/logger.ts): without it,
// fail() does not know the route already logged and writes a 2nd line that does not exist in production.
vi.mock("@/lib/logger", async () => {
  const { registrarRequestIdLogado: recordLoggedRequestId } = await vi.importActual<typeof RequestIdLogado>("@/lib/log/request-id-logado");
  return {
    logger: {
      error: (...args: [string, Record<string, unknown>?]) => { recordLoggedRequestId(args[1]); h.logError(...args); },
      warn: h.logWarn, info: vi.fn(), debug: vi.fn(),
    },
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: h.taxaOk }) }));
vi.mock("@/lib/cobranca/emails", () => ({ emailDoAdminDaEmpresa: h.emailDoAdmin }));
vi.mock("@/lib/cobranca/contratacao", () => ({ lerIntencaoDeContratacao: h.intencao }));

import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";

import { POST } from "./route";

const ORG = "ffffffff-0000-4000-8000-000000000001";
const KEY = "3f1c2d4e-0000-4000-8000-000000000001";
const NONCE = "9a8b7c6d-0000-4000-8000-000000000002";
const IN_TEST = {
  plano_id: "plano-a", estado: "trial", trial_ate: "2026-10-20T00:00:00.000Z", provedor: null, provedor_cliente_id: null,
  checkout_url: null, checkout_expira_em: null,
};
interface World { linha: Record<string, unknown> | null; reservaOk: boolean }
let m: World;

function responder(c: Cadeia): Resposta {
  if (c.tabela === "organizations") return { data: { legal_name: "Loja Legal Ltda", display_name: "Store" } };
  if (c.tabela === "cobranca_planos") return { data: { id: "plano-a", nome: "Essencial", preco_cents: 4990, intervalo: "mes" } };
  if (operacao(c) === "select") return { data: m.linha };
  if (filtros(c).some((f) => f[0] === "or")) return m.reservaOk ? { data: { organization_id: ORG } } : { data: null };
  return { data: { organization_id: ORG } };
}

const subscribe = (body?: Record<string, unknown>) =>
  POST(
    new NextRequest("http://localhost/api/v1/cobranca/assinatura/checkout", {
      method: "POST",
      headers: { "Idempotency-Key": KEY, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
const updates = () => h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update").map((c) => argumentos(c, "update")?.[0] as Record<string, unknown>);
const errorBody = async (res: Response) => ((await res.json()) as { error: { code: string; details?: unknown } }).error;
const CNPJ = ["11", "222", "333", "0001", "81"].join("");
const readSubscription = () => h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas");

beforeEach(() => {
  vi.clearAllMocks();
  h.ligada = true;
  h.intencao.mockResolvedValue(null);
  h.provedor = "stripe";
  h.taxaOk = true;
  m = { linha: { ...IN_TEST }, reservaOk: true };
  h.banco = bancoFalso(responder);
  h.papel.mockResolvedValue({ ok: true, user: { id: "admin-1", email: "admin@loja.com" }, org: { orgId: ORG } });
  h.ad.garantirCliente.mockResolvedValue("cus_novo");
  h.emailDoAdmin.mockResolvedValue("ana@loja.com");
  h.ad.iniciarAssinatura.mockResolvedValue({ url: "https://checkout.stripe.com/c/pay/cs_1", expiraEm: new Date("2026-10-11T12:00:00Z"), assinaturaRef: null });
});

describe("subscription checkout", () => {
  it("automatic continuation revalidates the intent and uses the click key, never the intent nonce", async () => {
    h.intencao.mockResolvedValue({ id: NONCE, planoId: "plano-a" });
    expect((await subscribe({ continuar_cadastro: true, volta: "contratacao" })).status).toBe(200);
    expect(h.intencao).toHaveBeenCalledWith(h.banco.cliente, "admin-1", ORG);
    expect(h.ad.iniciarAssinatura).toHaveBeenCalledWith(expect.objectContaining({ chaveIdempotencia: KEY, urlDeVolta: expect.stringMatching(/para=contratacao$/) }));
  });
  it("automatic continuation without an Idempotency-Key generates a new key, not the intent nonce", async () => {
    h.intencao.mockResolvedValue({ id: NONCE, planoId: "plano-a" });
    const res = await POST(new NextRequest("http://localhost/api/v1/cobranca/assinatura/checkout", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ continuar_cadastro: true }),
    }));
    expect(res.status).toBe(200);
    const key = (h.ad.iniciarAssinatura.mock.calls[0]![0] as { chaveIdempotencia: string }).chaveIdempotencia;
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(key).not.toBe(NONCE);
  });
  it("without proof of intent it neither reserves nor calls the gateway automatically", async () => {
    expect((await subscribe({ continuar_cadastro: true })).status).toBe(409);
    expect(updates()).toEqual([]);
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });
  it("a plan different from the authenticated commitment is rejected before the reservation and the provider", async () => {
    h.intencao.mockResolvedValue({ id: KEY, planoId: "plano-escolhido" });
    expect((await errorBody(await subscribe({ continuar_cadastro: true }))).code).toBe("state_conflict");
    expect(updates()).toEqual([]);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });
  it("the reservation requires the same plan read; the losing concurrent request never reaches the gateway", async () => {
    h.intencao.mockResolvedValue({ id: KEY, planoId: "plano-a" });
    m.reservaOk = false;
    expect((await errorBody(await subscribe({ continuar_cadastro: true }))).code).toBe("checkout_em_preparo");
    const reservation = readSubscription().find((c) => operacao(c) === "update" && filtros(c).some((f) => f[0] === "or"));
    expect(reservation).toBeDefined();
    expect(filtros(reservation!)).toContainEqual(["eq", "plano_id", "plano-a"]);
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });
  it("an unreadable intent is a recoverable error and does not run billing", async () => {
    h.intencao.mockRejectedValue(new Error("rede"));
    expect((await subscribe({ continuar_cadastro: true })).status).toBe(503);
    expect(updates()).toEqual([]);
    expect(h.logWarn).toHaveBeenCalledWith("cobranca.checkout.intencao_indisponivel", expect.objectContaining({ organizationId: ORG, erro: "rede" }));
  });
  it("feature disabled: 404; exempt company: 404; no provider connected: 409 with a message for non-technical users", async () => {
    h.ligada = false;
    expect((await subscribe()).status).toBe(404);
    h.ligada = true;
    m.linha = null;
    expect((await subscribe()).status).toBe(404);
    m.linha = { ...IN_TEST };
    h.provedor = null;
    expect((await errorBody(await subscribe())).code).toBe("provedor_nao_conectado");
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });

  it("⭐ a still-valid link is returned again without calling the provider (double click, browser back)", async () => {
    m.linha = { ...IN_TEST, checkout_url: "https://checkout.stripe.com/c/pay/cs_0", checkout_expira_em: new Date(Date.now() + 3_600_000).toISOString() };
    expect((await (await subscribe()).json()).data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_0" });
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });

  it("⭐ another click is generating the link: 409 checkout_em_preparo, without the provider", async () => {
    m.linha = { ...IN_TEST, checkout_expira_em: new Date(Date.now() + 60_000).toISOString() };
    expect((await errorBody(await subscribe())).code).toBe("checkout_em_preparo");
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });

  it("⭐ happy path: reservation, customer with the legal name and the company admin's email, checkout with the free trial, and the link is saved", async () => {
    const res = await subscribe();
    expect((await res.json()).data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_1" });
    const [reservation, gravacao] = updates();
    expect(reservation).toMatchObject({ checkout_url: null });
    expect(h.ad.garantirCliente).toHaveBeenCalledWith({ id: ORG, nome: "Loja Legal Ltda", email: "ana@loja.com", documento: null });
    const request = h.ad.iniciarAssinatura.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(request).toMatchObject({ clienteRef: "cus_novo", orgId: ORG, chaveIdempotencia: KEY, trialAte: new Date("2026-10-20T00:00:00.000Z") });
    expect(String(request.urlDeVolta)).toMatch(/\/cobranca\/volta\?para=painel$/);
    expect(gravacao).toMatchObject({ provedor: "stripe", modo: "teste", provedor_cliente_id: "cus_novo", checkout_url: "https://checkout.stripe.com/c/pay/cs_1", checkout_expira_em: "2026-10-11T12:00:00.000Z" });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.checkout_iniciado", organizationId: ORG, metadata: { provedor: "stripe", modo: "teste", plano_id: "plano-a" } }));
  });

  it("a subscription is already waiting for the first payment: 409 with the link, and the reservation is released", async () => {
    m.linha = { ...IN_TEST, provedor: "stripe", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 1, linkDePagamento: "https://invoice.stripe.com/i/x" });
    const res = await subscribe();
    expect(await errorBody(res)).toMatchObject({ code: "pagamento_em_andamento", details: { link_de_pagamento: "https://invoice.stripe.com/i/x" } });
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });

  it("⭐ overdue with a live subscription and NO payable invoice (paused): 409 sem_link_de_pagamento pointing to the portal, never a sentence that promises a link", async () => {
    m.linha = { ...IN_TEST, estado: "em_atraso", provedor: "stripe", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 1, linkDePagamento: null });
    const res = await subscribe();
    const e = await errorBody(res);
    expect(e.code).toBe("sem_link_de_pagamento");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });

  it("⭐ coming from the suspended-account hub: the provider returns to /account-suspended (/app would redirect and lose ?voltou=1)", async () => {
    await subscribe({ volta: "hub" });
    const request = h.ad.iniciarAssinatura.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(String(request.urlDeVolta)).toMatch(/\/cobranca\/volta\?para=hub$/);
    expect((await subscribe({ volta: "https://golpe.example.com" })).status).toBe(400);
  });

  it("more than 10 provider calls per minute from the same company: 429, without reserving (the key is ONE per installation)", async () => {
    h.taxaOk = false;
    const res = await subscribe();
    expect(res.status).toBe(429);
    expect(updates()).toEqual([]);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });

  it("provider down: 503 and the reservation is released", async () => {
    h.ad.iniciarAssinatura.mockRejectedValue(new ErroDoProvedor(503, "api_error", true));
    expect((await errorBody(await subscribe())).code).toBe("provedor_indisponivel");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });

  it("provider refused: 502", async () => {
    h.ad.garantirCliente.mockRejectedValue(new ErroDoProvedor(400, "parameter_invalid", false));
    expect((await subscribe()).status).toBe(502);
  });

  it("correlates the refusal with HTTP and code without dumping the body or a secret", async () => {
    const error = new ErroDoProvedor(400, "invalid_callback", false);
    Object.assign(error, { response: { description: "segredo-fixture", url: "https://fixture.invalid/?token=segredo-fixture" } });
    h.ad.iniciarAssinatura.mockRejectedValue(error);
    const res = await subscribe();
    expect(res.status).toBe(502);
    expect(h.logWarn).toHaveBeenCalledWith("cobranca: checkout recusado pelo provedor", {
      requestId: expect.any(String), organizationId: ORG, provedor: "stripe",
      status: 400, codigo: "invalid_callback", transitorio: false,
    });
    expect(JSON.stringify(h.logWarn.mock.calls)).not.toContain("segredo-fixture");
    expect(JSON.stringify(await res.json())).not.toContain("invalid_callback");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });

  it.each(["https://fixture.invalid/?token=segredo-fixture", "$aact_hmlg_fixture", "99991111140", "fixture@example.invalid"])(
    "does not log a provider code shaped like sensitive data: %s", async (unsafeCode) => {
      h.ad.iniciarAssinatura.mockRejectedValue(new ErroDoProvedor(400, unsafeCode, false));
      expect((await subscribe()).status).toBe(502);
      expect(h.logWarn).toHaveBeenCalledWith("cobranca: checkout recusado pelo provedor", expect.objectContaining({ codigo: "codigo_nao_publicavel" }));
      expect(JSON.stringify(h.logWarn.mock.calls)).not.toContain(unsafeCode);
    },
  );

  it("reservation lost to another click between read and write: 409 checkout_em_preparo", async () => {
    m.reservaOk = false;
    expect((await errorBody(await subscribe())).code).toBe("checkout_em_preparo");
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });

  it("⭐ releasing and saving the link only touch THIS request's reservation (a slow one does not overwrite the other's reservation)", async () => {
    h.ad.iniciarAssinatura.mockRejectedValue(new ErroDoProvedor(503, "api_error", true));
    await subscribe();
    const writes = h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update");
    const reservation = argumentos(writes[0]!, "update")?.[0] as { checkout_expira_em: string };
    const release = writes.at(-1)!;
    expect(filtros(release)).toContainEqual(["eq", "checkout_expira_em", reservation.checkout_expira_em]);
  });

  it("⭐ phase 3's link save also filters by this request's reservation", async () => {
    await subscribe();
    const writes = h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update");
    const reservation = argumentos(writes[0]!, "update")?.[0] as { checkout_expira_em: string };
    expect(filtros(writes[1]!)).toContainEqual(["eq", "checkout_expira_em", reservation.checkout_expira_em]);
  });

  it("⭐ the link save also checks the plan that generated it", async () => {
    await subscribe();
    const writes = h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update");
    expect(filtros(writes[1]!)).toContainEqual(["eq", "plano_id", IN_TEST.plano_id]);
  });

  it("⭐ an error that is not from the provider (database in phase 3): 500 in the envelope with X-Request-Id, logged without a secret, reservation released", async () => {
    let writes = 0;
    const base = responder;
    h.banco = bancoFalso((c) => {
      if (c.tabela === "cobranca_assinaturas" && operacao(c) === "update" && ++writes === 2) return { data: null, error: { code: "08006", message: "db caiu sk_test_segredo" } };
      return base(c);
    });
    const res = await subscribe();
    expect(res.status).toBe(500);
    expect((await errorBody(res)).code).toBe("internal_error");
    expect(res.headers.get("X-Request-Id")).toBeTruthy();
    expect(h.logError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.logError.mock.calls)).not.toContain("sk_test_segredo");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });
});

describe("subscription checkout through Asaas (PR 3b)", () => {
  it("⭐ Asaas without a customer and without a document: 422 documento_obrigatorio, without reserving or calling the provider", async () => {
    h.provedor = "asaas";
    const res = await subscribe();
    expect(res.status).toBe(422);
    expect((await errorBody(res)).code).toBe("documento_obrigatorio");
    expect(updates()).toEqual([]);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });

  it("document with a wrong check digit: 422 documento_invalido before reading the subscription", async () => {
    h.provedor = "asaas";
    const res = await subscribe({ documento: CNPJ.slice(0, 13) + "2" });
    expect(res.status).toBe(422);
    expect((await errorBody(res)).code).toBe("documento_invalido");
    expect(readSubscription()).toEqual([]);
  });

  it("⭐ Asaas with a valid document (masked): only garantirCliente receives it, already normalized — nothing saved, audited, or logged with it", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockResolvedValue("cus_asaas_1");
    const res = await subscribe({ documento: "11.222.333/0001-81" });
    expect(res.status).toBe(200);
    expect(h.ad.garantirCliente).toHaveBeenCalledWith({ id: ORG, nome: "Loja Legal Ltda", email: "ana@loja.com", documento: CNPJ });
    expect(JSON.stringify(updates())).not.toContain(CNPJ);
    expect(JSON.stringify(h.audit.mock.calls)).not.toContain(CNPJ);
    expect(JSON.stringify(h.logError.mock.calls)).not.toContain(CNPJ);
  });

  it("Asaas with the customer already created (resubscribe after canceling): it does not ask for the document again", async () => {
    h.provedor = "asaas";
    m.linha = { ...IN_TEST, estado: "cancelada", provedor: "asaas", provedor_cliente_id: "cus_asaas_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 0, linkDePagamento: null });
    expect((await subscribe()).status).toBe(200);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });

  it("⭐ Asaas: the customer is saved BEFORE creating the subscription (SUBSCRIPTION_CREATED arrives during the POST and must find the company)", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockResolvedValue("cus_asaas_1");
    let writesBeforeStart = -1;
    h.ad.iniciarAssinatura.mockImplementation(async () => {
      writesBeforeStart = updates().length;
      return { url: "https://sandbox.asaas.com/i/pay_1", expiraEm: null, assinaturaRef: "sub_asaas_1" };
    });
    expect((await subscribe({ documento: CNPJ })).status).toBe(200);
    expect(writesBeforeStart).toBe(2);
    expect(updates()[1]).toEqual({ provedor: "asaas", modo: "teste", provedor_cliente_id: "cus_asaas_1", updated_at: expect.any(String) });
    const customer = h.banco.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update")[1]!;
    expect(filtros(customer)).toEqual(expect.arrayContaining([["is", "checkout_url", null]]));
    expect(filtros(customer).some((f) => f[0] === "eq" && f[1] === "checkout_expira_em")).toBe(true);
  });

  it("⭐ Asaas: phase 3 saves the subscription the provider already created (without it, the free-trial change would not reach Asaas)", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockResolvedValue("cus_asaas_1");
    h.ad.iniciarAssinatura.mockResolvedValue({ url: "https://sandbox.asaas.com/i/pay_1", expiraEm: null, assinaturaRef: "sub_asaas_1" });
    expect((await subscribe({ documento: CNPJ })).status).toBe(200);
    expect(updates().at(-1)).toMatchObject({ provedor: "asaas", provedor_cliente_id: "cus_asaas_1", provedor_assinatura_id: "sub_asaas_1", checkout_url: "https://sandbox.asaas.com/i/pay_1" });
  });

  it("control: on Stripe nothing changes — two writes (reservation and phase 3) and no subscription saved on Subscribe", async () => {
    await subscribe();
    expect(updates()).toHaveLength(2);
    expect(updates()[1]).not.toHaveProperty("provedor_assinatura_id");
  });

  it("⭐ Asaas refused a document with correct digits: 422 documento_recusado, not the 502 'talk to whoever administers'", async () => {
    h.provedor = "asaas";
    h.ad.garantirCliente.mockRejectedValue(new ErroDoProvedor(400, "invalid_cpfCnpj", false));
    const res = await subscribe({ documento: CNPJ });
    expect(res.status).toBe(422);
    expect((await errorBody(res)).code).toBe("documento_recusado");
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });
});

describe("#2961: paid entry and prorated adjustment vs. full checkout (both doors go through gerarLinkDePagamento)", () => {
  const ADJUSTMENT = {
    troca_id: "troca-1", plano_troca_pendente_id: "plano-b", troca_status: "aguardando_pagamento",
    troca_pagamento_ref: "pay_ajuste", troca_pagamento_url: "https://sandbox.asaas.com/i/pay_ajuste",
    troca_reserva_ate: new Date(Date.now() + 10 * 86_400_000).toISOString(),
  };

  it("⭐ pending adjustment with a LIVE subscription: 409 pagamento_em_andamento, no full checkout", async () => {
    m.linha = { ...IN_TEST, ...ADJUSTMENT, estado: "ativa", trial_ate: null, provedor: "asaas", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 1, linkDePagamento: null });
    expect((await errorBody(await subscribe())).code).toBe("sem_link_de_pagamento");
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 1, linkDePagamento: "https://sandbox.asaas.com/i/pay_mensal" });
    expect((await errorBody(await subscribe())).code).toBe("pagamento_em_andamento");
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
  });

  it("⭐ pending entry (0-day trial, no customer): checkout IS the entry, and the second click returns the SAME link", async () => {
    const createdAt = new Date(Date.now() - 60_000).toISOString();
    m.linha = { ...IN_TEST, trial_ate: createdAt, pagamento_inicial_pendente: true };
    expect((await (await subscribe()).json()).data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_1" });
    expect(h.ad.iniciarAssinatura).toHaveBeenCalledTimes(1);
    m.linha = { ...m.linha, provedor: "stripe", provedor_cliente_id: "cus_novo", checkout_url: "https://checkout.stripe.com/c/pay/cs_1", checkout_expira_em: new Date(Date.now() + 3_600_000).toISOString() };
    expect((await (await subscribe()).json()).data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_1" });
    expect(h.ad.iniciarAssinatura).toHaveBeenCalledTimes(1);
  });

  it("⭐ pending adjustment with a DEAD subscription (Asaas cancels immediately): the adjustment dies at the provider BEFORE the full checkout", async () => {
    m.linha = { ...IN_TEST, ...ADJUSTMENT, estado: "cancelada", trial_ate: null, provedor: "asaas", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 0, linkDePagamento: null });
    h.ad.lerPagamentoProporcional.mockResolvedValue("pendente");
    h.ad.iniciarAssinatura.mockResolvedValue({ url: "https://sandbox.asaas.com/i/pay_cheio", expiraEm: null, assinaturaRef: "sub_nova" });
    expect((await subscribe()).status).toBe(200);
    expect(h.ad.expirarSessao).toHaveBeenCalledWith("pay_ajuste");
    const desistencia = h.banco.cadeias.find((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update" && (argumentos(c, "update")?.[0] as Record<string, unknown>).troca_id === null)!;
    expect(filtros(desistencia)).toContainEqual(["eq", "troca_id", "troca-1"]);
    expect(h.ad.expirarSessao.mock.invocationCallOrder[0]!).toBeLessThan(h.ad.iniciarAssinatura.mock.invocationCallOrder[0]!);
  });

  it("⭐ adjustment already PAID with the dead subscription: 409 troca_pendente, no full checkout, reservation released", async () => {
    m.linha = { ...IN_TEST, ...ADJUSTMENT, estado: "cancelada", trial_ate: null, provedor: "asaas", provedor_cliente_id: "cus_1" };
    h.ad.lerSituacao.mockResolvedValue({ assinaturasVivas: 0, linkDePagamento: null });
    h.ad.lerPagamentoProporcional.mockResolvedValue("pago");
    expect((await errorBody(await subscribe())).code).toBe("troca_pendente");
    expect(h.ad.iniciarAssinatura).not.toHaveBeenCalled();
    expect(updates().at(-1)).toEqual({ checkout_expira_em: null });
  });

  it("⭐ the clicker is the owner/provisional user (company with no provider customer): the customer is created with the company admin's email", async () => {
    h.papel.mockResolvedValue({ ok: true, user: { id: "dono-1", email: "dono@instalacao.com" }, org: { orgId: ORG } });
    m.linha = { ...IN_TEST, trial_ate: new Date(Date.now() - 60_000).toISOString(), pagamento_inicial_pendente: true };
    await subscribe();
    expect(h.ad.garantirCliente).toHaveBeenCalledWith(expect.objectContaining({ email: "ana@loja.com" }));
  });

  it("company with only the provisional owner (no real admin): 409 empresa_sem_email; unreadable admins: 500 without the address in the log", async () => {
    h.emailDoAdmin.mockResolvedValue(null);
    expect((await errorBody(await subscribe())).code).toBe("empresa_sem_email");
    h.emailDoAdmin.mockRejectedValue(new Error("admins ilegíveis (08006)"));
    const res = await subscribe();
    expect(res.status).toBe(500);
    expect(h.ad.garantirCliente).not.toHaveBeenCalled();
  });
});
