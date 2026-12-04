import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, filtros, operacao, valorDoFiltro, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

vi.mock("@/lib/cobranca/provedores", () => ({
  adaptador: () => {
    throw new Error("use deps.adaptador no teste");
  },
}));

import { ErroDoProvedor, type AdaptadorDeCobranca } from "@/lib/cobranca/provedores/contrato";

import { trocarPlanoDaOrg } from "./troca";

const ORG = "eeeeeeee-0000-4000-8000-000000000001";
const NOW = new Date("2026-10-10T12:00:00Z");
const plan = (id: string, extra: Record<string, unknown> = {}) => ({
  id, nome: id, preco_cents: 4990, moeda: "BRL", intervalo: "mes", max_assentos: 5, max_canais: 2, arquivado_em: null, oferecido_ao_cliente: true, ...extra,
});
const PLANS = [
  plan("basico"), plan("pro", { preco_cents: 9990 }), plan("mini", { max_assentos: 1 }), plan("anual", { intervalo: "ano" }),
  plan("negociado", { preco_cents: 2990, oferecido_ao_cliente: false }),
  plan("dolar", { preco_cents: 9990, moeda: "USD" }),
];

interface World { linha: Record<string, unknown> | null; assentos: number; canais: number; casPerdido: boolean; falharAoRegistrarPagamento: boolean }
let m: World;
let database: BancoFalso;
const switchInProvider = vi.fn<AdaptadorDeCobranca["trocarPlano"]>();
const expireSession = vi.fn<AdaptadorDeCobranca["expirarSessao"]>();
const startAdjustmentProportional = vi.fn<AdaptadorDeCobranca["iniciarAjusteProporcional"]>();
const readPaymentProportional = vi.fn<AdaptadorDeCobranca["lerPagamentoProporcional"]>();

function reply(c: Cadeia): Resposta {
  if (c.tabela === "cobranca_planos") return { data: PLANS.find((p) => p.id === valorDoFiltro(c, "eq", "id")) ?? null };
  if (c.tabela === "user_organizations") return { count: m.assentos };
  if (c.tabela === "channel_sessions") return { count: m.canais };
  if (m.falharAoRegistrarPagamento && operacao(c) === "update" && argumentos(c, "update")?.[0] &&
      (argumentos(c, "update")?.[0] as Record<string, unknown>).troca_status === "aguardando_pagamento") {
    return { data: null, error: { message: "database unavailable" } };
  }
  if (operacao(c) === "select") return { data: m.linha };
  return m.casPerdido ? { data: null } : { data: { organization_id: ORG } };
}

const switchLocal = (planId: string, source?: "empresa" | "dono") =>
  trocarPlanoDaOrg(database.cliente as never, ORG, planId, {
    adaptador: () => ({ trocarPlano: switchInProvider, expirarSessao: expireSession, iniciarAjusteProporcional: startAdjustmentProportional, lerPagamentoProporcional: readPaymentProportional } as unknown as AdaptadorDeCobranca),
    agora: () => NOW,
    origem: source,
  });
const writes = () => database.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update");
const IN_TEST = { plano_id: "basico", plano_agendado_id: null, estado: "trial", trial_ate: "2026-10-20T00:00:00Z", provedor: null, provedor_assinatura_id: null, proximo_vencimento: null, checkout_url: null, checkout_expira_em: null, checkout_sessao_id: null };
const PAYING = { ...IN_TEST, estado: "ativa", provedor: "stripe", provedor_cliente_id: "cus_1", provedor_assinatura_id: "sub_1", periodo_pago_desde: "2026-10-01T00:00:00Z", proximo_vencimento: "2026-11-01T00:00:00Z" };

beforeEach(() => {
  vi.clearAllMocks();
  m = { linha: { ...IN_TEST }, assentos: 1, canais: 1, casPerdido: false, falharAoRegistrarPagamento: false };
  database = bancoFalso(reply);
  switchInProvider.mockResolvedValue(undefined);
  expireSession.mockResolvedValue(undefined);
  startAdjustmentProportional.mockResolvedValue({ pagamentoRef: "pay_adjustment_1", url: "https://pay.example/adjustment" });
  readPaymentProportional.mockResolvedValue("pendente");
});

describe("Change organization plan", () => {
  it("Providerless free trial applies immediately using compare-and-set on the read plan", async () => {
    expect(await switchLocal("pro")).toMatchObject({ ok: true, changed: true, quando: "imediato", planoId: "pro" });
    expect(Object.keys(argumentos(writes()[0]!, "update")?.[0] as object).sort()).toEqual(["plano_agendado_id", "plano_id", "updated_at"]);
    expect(filtros(writes()[0]!)).toEqual([["eq", "organization_id", ORG], ["eq", "plano_id", "basico"], ["is", "plano_agendado_id", null], ["is", "provedor", null], ["is", "checkout_expira_em", null]]);
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("⭐ Free trial with a provider changes the first charge price remotely and applies immediately (D-13)", async () => {
    m.linha = { ...IN_TEST, provedor: "stripe", provedor_assinatura_id: "sub_1" };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, quando: "imediato", planoId: "pro" });
    expect(switchInProvider).toHaveBeenCalledWith({ assinaturaRef: "sub_1", plano: { id: "pro", nome: "pro", precoCents: 9990, moeda: "BRL", intervalo: "mes" } });
  });

  it("⭐ Upgrade with a full open charge and overdue row rejects without adjustment against an old period", async () => {
    m.linha = { ...PAYING, provedor: "asaas", provedor_assinatura_id: "sub_nova", checkout_url: "https://pay.example/cheia", checkout_expira_em: "2026-10-11T12:00:00Z" };
    expect(await switchLocal("pro", "empresa")).toMatchObject({ ok: false, status: 409, code: "pagamento_do_periodo_pendente" });
    expect(startAdjustmentProportional).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it("⭐ Upgrade with an unknown paid period rejects without changing plan or price", async () => {
    m.linha = { ...PAYING, periodo_pago_desde: null };
    expect(await switchLocal("pro")).toMatchObject({ ok: false, status: 409, code: "periodo_indisponivel" });
    expect(writes()).toEqual([]);
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("Returning to the current plan undoes scheduling and restores provider price", async () => {
    m.linha = { ...PAYING, plano_agendado_id: "pro" };
    expect(await switchLocal("basico")).toMatchObject({ ok: true, quando: "agendado", planoAgendadoId: null });
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({ plano_agendado_id: null });
  });

  const WITH_ADJUSTMENT = { ...PAYING, troca_id: "troca-1", plano_troca_pendente_id: "pro", troca_status: "aguardando_pagamento", troca_pagamento_ref: "pay-1", troca_reserva_ate: "2026-11-01T00:00:00Z" };
  const clearedAChange = () => writes().some((c) => (argumentos(c, "update")?.[0] as Record<string, unknown>).troca_id === null);

  it("⭐ Another plan with an open adjustment first expires the provider charge, forgets it locally and proceeds", async () => {
    m.linha = { ...WITH_ADJUSTMENT };
    expect(await switchLocal("mini")).toMatchObject({ ok: true, quando: "agendado", planoAgendadoId: "mini" });
    expect(expireSession).toHaveBeenCalledWith("pay-1");
    expect(expireSession.mock.invocationCallOrder[0]!).toBeLessThan(switchInProvider.mock.invocationCallOrder[0]!);
    const cleanup = writes().find((c) => (argumentos(c, "update")?.[0] as Record<string, unknown>).troca_id === null);
    expect(filtros(cleanup!)).toContainEqual(["eq", "troca_id", "troca-1"]);
  });

  it("⭐ Another plan with an ALREADY PAID adjustment cannot withdraw: 409 troca_pendente without expiration or cleanup", async () => {
    m.linha = { ...WITH_ADJUSTMENT };
    readPaymentProportional.mockResolvedValue("pago");
    expect(await switchLocal("mini")).toMatchObject({ ok: false, status: 409, code: "troca_pendente" });
    expect(expireSession).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("Another plan whose provider refuses expiration for an issued boleto returns 409 troca_pendente and retains the charge", async () => {
    m.linha = { ...WITH_ADJUSTMENT };
    expireSession.mockRejectedValue(new ErroDoProvedor(400, "sessao_nao_expiravel", false));
    expect(await switchLocal("mini")).toMatchObject({ ok: false, status: 409, code: "troca_pendente" });
    expect(clearedAChange()).toBe(false);
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("A rejected request for excessive usage does not sacrifice the open adjustment", async () => {
    m.linha = { ...WITH_ADJUSTMENT };
    m.assentos = 3;
    expect(await switchLocal("mini")).toMatchObject({ ok: false, code: "plan_limit_reached" });
    expect(expireSession).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("⭐ An OWNER requesting upgrade after trial schedules a negotiated plan without a standalone difference charge", async () => {
    m.linha = { ...PAYING };
    expect(await switchLocal("pro", "dono")).toMatchObject({ ok: true, changed: true, quando: "agendado", planoAgendadoId: "pro" });
    expect(startAdjustmentProportional).not.toHaveBeenCalled();
    expect(switchInProvider).toHaveBeenCalledOnce();
  });

  it("An OWNER requesting the SAME plan as the open adjustment discards the adjustment and schedules", async () => {
    m.linha = { ...WITH_ADJUSTMENT };
    expect(await switchLocal("pro", "dono")).toMatchObject({ ok: true, quando: "agendado", planoAgendadoId: "pro" });
    expect(expireSession).toHaveBeenCalledWith("pay-1");
    expect(startAdjustmentProportional).not.toHaveBeenCalled();
  });

  it("⭐ Adjustment below provider minimum schedules rather than submitting a charge the provider would reject", async () => {
    m.linha = { ...PAYING, proximo_vencimento: "2026-10-10T18:00:00Z", periodo_pago_desde: "2026-09-10T18:00:00Z" };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, quando: "agendado", planoAgendadoId: "pro" });
    expect(startAdjustmentProportional).not.toHaveBeenCalled();
  });

  it("⭐ Repeating an upgrade after its calculated period expires replaces the old charge using the current calculation", async () => {
    m.linha = { ...WITH_ADJUSTMENT, troca_reserva_ate: "2026-10-01T00:00:00Z" };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, quando: "pagamento_pendente", urlPagamento: "https://pay.example/adjustment" });
    expect(expireSession).toHaveBeenCalledWith("pay-1");
    expect(startAdjustmentProportional).toHaveBeenCalledOnce();
  });

  it("Repeating the same upgrade request returns the pending link without duplicate billing", async () => {
    m.linha = { ...PAYING, troca_id: "troca-1", plano_troca_pendente_id: "pro", troca_status: "aguardando_pagamento", troca_pagamento_ref: "pay-1", troca_pagamento_url: "https://pay.example/existing" };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, changed: false, quando: "pagamento_pendente", urlPagamento: "https://pay.example/existing" });
    expect(readPaymentProportional).toHaveBeenCalledWith("pay-1");
    expect(startAdjustmentProportional).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("Persists proration charge before returning the link", async () => {
    m.linha = { ...PAYING, provedor_cliente_id: "cus_1", periodo_pago_desde: "2026-10-01T00:00:00Z" };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, quando: "pagamento_pendente", urlPagamento: "https://pay.example/adjustment" });
    expect(startAdjustmentProportional).toHaveBeenCalledOnce();
    const save = writes().find((c) => (argumentos(c, "update")?.[0] as Record<string, unknown>).troca_status === "aguardando_pagamento");
    expect(save).toBeDefined();
    expect(filtros(save!)).toContainEqual(["eq", "troca_id", expect.any(String)]);
    expect(filtros(save!)).toContainEqual(["eq", "troca_status", "criando"]);
    expect(argumentos(save!, "update")?.[0]).toMatchObject({ troca_reserva_ate: "2026-11-01T00:00:00Z" });
    expect(expireSession).not.toHaveBeenCalled();
  });

  it("If a created payment cannot be recorded, returns no link and attempts charge invalidation", async () => {
    m.linha = { ...PAYING, provedor_cliente_id: "cus_1", periodo_pago_desde: "2026-10-01T00:00:00Z" };
    m.falharAoRegistrarPagamento = true;
    expect(await switchLocal("pro")).toMatchObject({ ok: false, status: 500, code: "pagamento_nao_registrado" });
    expect(expireSession).toHaveBeenCalledWith("pay_adjustment_1");
  });

  it.each(["em_atraso", "cancelada"])("State %s: 409 pagamento_pendente without calling the provider", async (state) => {
    m.linha = { ...PAYING, estado: state };
    expect(await switchLocal("pro")).toMatchObject({ ok: false, status: 409, code: "pagamento_pendente" });
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("Usage beyond the new plan returns 409 plan_limit_reached with required removals before provider access", async () => {
    m.assentos = 3;
    expect(await switchLocal("mini")).toMatchObject({ ok: false, code: "plan_limit_reached", details: { excedente: { assentos: 2 } } });
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("⭐ Provider outage returns 503 provedor_indisponivel without saving", async () => {
    m.linha = { ...PAYING };
    switchInProvider.mockRejectedValue(new ErroDoProvedor(503, "api_error", true));
    expect(await switchLocal("mini")).toMatchObject({ ok: false, status: 503, code: "provedor_indisponivel" });
    expect(writes()).toEqual([]);
  });

  it("⭐ Asaas refusal for a pending current period returns the specified 409 code without saving", async () => {
    m.linha = { ...PAYING };
    switchInProvider.mockRejectedValue(new ErroDoProvedor(null, "pagamento_do_periodo_pendente", false));
    expect(await switchLocal("mini")).toMatchObject({
      ok: false, status: 409, code: "pagamento_do_periodo_pendente", message: PHRASE_OF_PERIOD_PENDING,
    });
    expect(writes()).toEqual([]);
  });

  it("Another interval returns 422 plano_invalido", async () => {
    expect(await switchLocal("anual")).toMatchObject({ ok: false, status: 422, code: "plano_invalido" });
  });

  it("⭐ Another currency (migration 9332) returns 422 plano_invalido for both company and owner", async () => {
    expect(await switchLocal("dolar")).toMatchObject({ ok: false, status: 422, code: "plano_invalido", message: "Choose a plan in the same currency as the current subscription." });
    expect(await switchLocal("dolar", "dono")).toMatchObject({ ok: false, status: 422, code: "plano_invalido" });
    expect(writes()).toEqual([]);
  });

  it("⭐ A negotiated unoffered plan cannot be selected by the COMPANY but can be assigned by the OWNER", async () => {
    expect(await switchLocal("negociado")).toMatchObject({ ok: false, status: 422, code: "plano_invalido" });
    expect(await switchLocal("negociado", "dono")).toMatchObject({ ok: true, quando: "imediato", planoId: "negociado" });
  });
  it("⭐ Free-trial compare-and-set checks the link as read", async () => {
    await switchLocal("pro");
    expect(filtros(writes()[0]!)).toContainEqual(["is", "checkout_expira_em", null]);
    m.linha = { ...IN_TEST, provedor: "stripe", checkout_url: "https://checkout.stripe.com/c/pay/cs_x", checkout_expira_em: "2026-10-01T00:00:00Z" };
    await switchLocal("pro");
    expect(filtros(writes()[1]!)).toContainEqual(["eq", "checkout_expira_em", "2026-10-01T00:00:00Z"]);
  });

  it("⭐ Losing CAS after provider acceptance returns 409 and restores the database-recorded price", async () => {
    m.linha = { ...PAYING };
    m.casPerdido = true;
    switchInProvider.mockImplementationOnce(async () => { m.linha = { ...PAYING, plano_agendado_id: "pro" }; });
    expect(await switchLocal("mini")).toMatchObject({ ok: false, status: 409, code: "state_conflict" });
    expect(switchInProvider).toHaveBeenCalledTimes(2);
    expect(switchInProvider.mock.calls[1]![0].plano.id).toBe("pro");
    expect(filtros(writes()[0]!)).toContainEqual(["is", "plano_agendado_id", null]);
  });

  it("Lost CAS followed by failed rollback reports the divergence", async () => {
    m.linha = { ...PAYING };
    m.casPerdido = true;
    switchInProvider.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new ErroDoProvedor(503, "api_error", true));
    const r = await switchLocal("mini");
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect((r as { message: string }).message).toContain("The price at the payment provider may differ from the recorded plan; check with whoever administers the system.");
  });

  it("A transient provider outcome does not claim nothing changed", async () => {
    m.linha = { ...PAYING };
    switchInProvider.mockRejectedValueOnce(new ErroDoProvedor(503, "api_error", true));
    const r = await switchLocal("mini");
    expect(r).toMatchObject({ ok: false, status: 503 });
    expect((r as { message: string }).message).not.toContain("Nothing changed");
  });

  it.each([
    ["plano atual arquivado", { arquivado_em: "2026-01-01T00:00:00Z" }],
    ["plano atual negociado", { oferecido_ao_cliente: false }],
  ])("⭐ Undoing scheduling is not rejected by %s", async (_n, extra) => {
    PLANS.push(plan("atualx", extra));
    try {
      m.linha = { ...PAYING, plano_id: "atualx", plano_agendado_id: "pro" };
      expect(await switchLocal("atualx")).toMatchObject({ ok: true, quando: "agendado", planoAgendadoId: null });
    } finally { PLANS.pop(); }
  });

  it("⭐ Free trial with an open payment link rejects the switch with 409 checkout_em_aberto and changes nothing", async () => {
    m.linha = { ...IN_TEST, provedor: "stripe", checkout_url: "https://pagar.exemplo/s1", checkout_expira_em: "2026-10-10T13:00:00Z" };
    expect(await switchLocal("pro")).toMatchObject({ ok: false, status: 409, code: "checkout_em_aberto" });
    expect(writes()).toEqual([]);
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("⭐ #2609 An open link with a stored session expires remotely, completes the switch and clears the link", async () => {
    m.linha = {
      ...IN_TEST, provedor: "stripe",
      checkout_url: "https://pagar.exemplo/s1", checkout_expira_em: "2026-10-10T13:00:00Z", checkout_sessao_id: "cs_aberta_1",
    };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, changed: true, quando: "imediato", planoId: "pro" });
    expect(expireSession).toHaveBeenCalledOnce();
    expect(expireSession).toHaveBeenCalledWith("cs_aberta_1");
    expect(switchInProvider).not.toHaveBeenCalled();
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({
      plano_id: "pro", checkout_url: null, checkout_expira_em: null, checkout_sessao_id: null,
    });
  });

  it("#2609 Unconfirmed provider expiration returns 503 without changes because the old link remains valid", async () => {
    m.linha = {
      ...IN_TEST, provedor: "stripe",
      checkout_url: "https://pagar.exemplo/s1", checkout_expira_em: "2026-10-10T13:00:00Z", checkout_sessao_id: "cs_aberta_1",
    };
    expireSession.mockRejectedValueOnce(new ErroDoProvedor(503, "api_error", true));
    expect(await switchLocal("pro")).toMatchObject({ ok: false, status: 503, code: "provedor_indisponivel" });
    expect(writes()).toEqual([]);
  });

  it("#2609 Provider expiration refusal for an already paid session preserves the usual rejection without changes", async () => {
    m.linha = {
      ...IN_TEST, provedor: "stripe",
      checkout_url: "https://pagar.exemplo/s1", checkout_expira_em: "2026-10-10T13:00:00Z", checkout_sessao_id: "cs_paga_1",
    };
    expireSession.mockRejectedValueOnce(new ErroDoProvedor(400, "invalid_request_error", false));
    expect(await switchLocal("pro")).toMatchObject({ ok: false, status: 409, code: "checkout_em_aberto" });
    expect(writes()).toEqual([]);
    expect(switchInProvider).not.toHaveBeenCalled();
  });

  it("Free trial with an expired payment link switches immediately and removes the link", async () => {
    m.linha = { ...IN_TEST, provedor: "stripe", checkout_url: "https://pagar.exemplo/s1", checkout_expira_em: "2026-10-10T11:00:00Z" };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, quando: "imediato", planoId: "pro" });
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({ plano_id: "pro", checkout_url: null, checkout_expira_em: null });
  });

  it("Undoing scheduling with usage exceeding the current plan does not return 409 plan_limit_reached", async () => {
    m.linha = { ...PAYING, plano_id: "mini", plano_agendado_id: "pro" };
    m.assentos = 3;
    expect(await switchLocal("mini")).toMatchObject({ ok: true, planoAgendadoId: null });
  });
});

const PHRASE_OF_PERIOD_PENDING =
  'The current monthly fee hasn\'t been paid yet. Pay in "Pay now" and change plans after the payment is confirmed (Pix: minutes; bank slip: up to 1 business day).';

describe("Free-trial change with an existing Asaas subscription (PR 3b)", () => {
  const INVOICE = "https://sandbox.asaas.com/i/pay_1";

  it("⭐ Provider updates the open invoice price and PRESERVES its link; the next subscribe action returns that invoice", async () => {
    m.linha = { ...IN_TEST, provedor: "asaas", provedor_assinatura_id: "sub_asaas_1", checkout_url: INVOICE };
    expect(await switchLocal("pro")).toMatchObject({ ok: true, quando: "imediato", planoId: "pro" });
    expect(switchInProvider).toHaveBeenCalledWith({ assinaturaRef: "sub_asaas_1", plano: { id: "pro", nome: "pro", precoCents: 9990, moeda: "BRL", intervalo: "mes" } });
    expect(Object.keys(argumentos(writes()[0]!, "update")?.[0] as object).sort()).toEqual(["plano_agendado_id", "plano_id", "updated_at"]);
  });

  it("Control: without a provider subscription, clears the pending old-price link as in PR 3a", async () => {
    m.linha = { ...IN_TEST, checkout_url: "https://checkout.stripe.com/c/pay/cs_1" };
    await switchLocal("pro");
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({ checkout_url: null, checkout_expira_em: null });
  });
});
