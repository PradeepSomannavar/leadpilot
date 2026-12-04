import { beforeEach, describe, expect, it, vi } from "vitest";

import { argumentos, bancoFalso, filtros, operacao, type BancoFalso, type Cadeia, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

import type { AdaptadorDeCobranca, Situacao } from "@/lib/cobranca/provedores/contrato";

const h = vi.hoisted(() => ({ audit: vi.fn(), invalidateOrganization: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/auth/cache-curto", () => ({ invalidateOrganization: h.invalidateOrganization }));
vi.mock("@/lib/cobranca/provedores", () => ({
  adaptador: () => {
    throw new Error("use deps.adaptador no teste");
  },
}));
vi.mock("@/lib/cobranca/emails", () => ({ enviarAvisoAosAdmins: vi.fn() }));
vi.mock("@/lib/cobranca/configuracao", () => ({ toleranciaDias: async () => 7 }));

import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";

import { sincronizar, type DependenciasDaCobranca } from "./sincronizar";

const ORG = "bbbbbbbb-0000-4000-8000-000000000001";
const NOW = new Date("2026-10-10T12:00:00Z");
const TIME = 3_600_000;
const has = (hours: number) => new Date(NOW.getTime() - hours * TIME).toISOString();

const ROW = {
  organization_id: ORG, plano_id: "plano-a", plano_agendado_id: null, estado: "ativa", trial_ate: null,
  provedor: "stripe", provedor_cliente_id: "cus_1", provedor_assinatura_id: "sub_1", vencida_desde: null,
  proximo_vencimento: "2026-11-01T00:00:00.000Z", cancela_no_fim: false, prazo_extra_ate: null,
  ultimo_aviso: null, ultimo_aviso_em: null, relida_em: has(1), link_de_pagamento: null, assinaturas_vivas: 1,
  checkout_url: null, checkout_expira_em: null, updated_at: has(1),
};

function statusLocal(p: Partial<Situacao> = {}): Situacao {
  return {
    assinaturaRef: "sub_1", existe: true, assinaturasVivas: 1, cancelada: false, cancelaNoFim: false, emAtraso: false,
    vencidaDesde: null, proximoVencimento: new Date("2026-11-01T00:00:00Z"), jaPagou: true, emTesteNoProvedorAte: null,
    pagamentoSemAssinaturaViva: false, linkDePagamento: null, statusBruto: "active", precoCents: null, ...p,
  };
}

interface World {
  linha: Record<string, unknown> | null;
  plano: Record<string, unknown> | null;
  org: Record<string, unknown>;
  casPerdidos: number;
  aoPerder: (() => void) | null;
  avisoGanho: boolean;
  suspensaoAceita: boolean;
}
let m: World;
let database: BancoFalso;
const read = vi.fn<AdaptadorDeCobranca["lerSituacao"]>();
const cancelInEnd = vi.fn<AdaptadorDeCobranca["cancelarNoFim"]>();
const sendNotice = vi.fn();

function reply(c: Cadeia): Resposta {
  if (c.tabela === "organizations") return { data: m.org };
  if (c.tabela === "agent_inbox_items") return { data: null };
  if (c.tabela === "cobranca_planos") return { data: m.plano };
  const op = operacao(c);
  if (op === "select") return { data: m.linha };
  const fields = argumentos(c, "update")?.[0] as Record<string, unknown>;
  const isCompareAndSet = filtros(c).some((f) => f[0] === "or" || (f[0] === "eq" && f[1] === "updated_at"));
  if (isCompareAndSet && m.casPerdidos > 0) {
    m.casPerdidos -= 1;
    m.aoPerder?.();
    return { data: null };
  }
  if (m.linha) m.linha = { ...m.linha, ...fields };
  return { data: { organization_id: ORG } };
}

function rpc(name: string): Resposta {
  if (name === "fn_cobranca_registrar_aviso") return { data: m.avisoGanho };
  if (name === "fn_cobranca_suspender_se_devendo") return { data: { changed: m.suspensaoAceita } };
  return { data: { changed: true } };
}

const deps = (): DependenciasDaCobranca => ({
  adaptador: () => ({ lerSituacao: read, cancelarNoFim: cancelInEnd } as unknown as AdaptadorDeCobranca),
  agora: () => NOW,
  tolerancia: async () => 7,
  enviarAviso: sendNotice,
});
const run = () => sincronizar(database.cliente as never, ORG, deps());
const writes = () => database.cadeias.filter((c) => c.tabela === "cobranca_assinaturas" && operacao(c) === "update");
const rpcs = (nameLocal: string) => database.rpcs.filter((r) => r.nome === nameLocal);
const actions = () => h.audit.mock.calls.map((c) => (c[0] as { action: string }).action);

beforeEach(() => {
  vi.clearAllMocks();
  m = {
    linha: { ...ROW },
    plano: { id: "plano-a", preco_cents: 4990 },
    org: { status: "active", suspended_kind: null, locale: "pt-BR", timezone: "America/Sao_Paulo" },
    casPerdidos: 0,
    aoPerder: null,
    avisoGanho: true,
    suspensaoAceita: true,
  };
  database = bancoFalso(reply, rpc);
  read.mockResolvedValue(statusLocal());
});

describe("Synchronize", () => {
  it("An exempt company without a row triggers no provider reads or writes", async () => {
    m.linha = null;
    expect(await run()).toEqual({ tipo: "isenta" });
    expect(read).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("Without a provider, makes no provider call and dunning converts an expired trial to debt with immediate final notice", async () => {
    m.linha = { ...ROW, provedor: null, provedor_cliente_id: null, provedor_assinatura_id: null, estado: "trial", trial_ate: has(24), assinaturas_vivas: 0, relida_em: null };
    expect(await run()).toEqual({ tipo: "sem_provedor", acao: "avisar" });
    expect(read).not.toHaveBeenCalled();
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({ estado: "em_atraso", vencida_desde: has(24) });
    const notice = rpcs("fn_cobranca_registrar_aviso")[0]?.args;
    expect(notice).toMatchObject({ p_org: ORG, p_aviso: "suspende_em_breve", p_severidade: "critical" });
    expect(notice?.p_corpo).toContain("free trial");
    expect(sendNotice).toHaveBeenCalledOnce();
  });

  it("⭐ Expired trial 49 h after final notice bypasses tolerance 7 and suspends with subscription wording", async () => {
    m.linha = {
      ...ROW, provedor: null, provedor_cliente_id: null, provedor_assinatura_id: null,
      estado: "em_atraso", trial_ate: has(24 * 6), vencida_desde: has(24 * 6), assinaturas_vivas: 0,
      ultimo_aviso: "suspende_em_breve", ultimo_aviso_em: has(49), relida_em: null,
    };
    expect(await run()).toEqual({ tipo: "sem_provedor", acao: "suspender" });
    expect(read).not.toHaveBeenCalled();
    expect(rpcs("fn_cobranca_suspender_se_devendo")[0]?.args).toEqual({ p_org: ORG, p_motivo: "Non-payment" });
    const noticeLocal = rpcs("fn_cobranca_registrar_aviso")[0]?.args;
    expect(noticeLocal).toMatchObject({ p_aviso: "suspensa", p_severidade: "critical" });
    expect(noticeLocal?.p_corpo).toContain("Subscribe in Plan and billing to reactivate right away.");
    expect(sendNotice).toHaveBeenCalledOnce();
  });

  it("⭐ Applies the read using compare-and-set on relida_em with payment link and audited state change", async () => {
    read.mockResolvedValue(statusLocal({ emAtraso: true, statusBruto: "past_due", linkDePagamento: "https://invoice.stripe.com/i/x" }));
    expect(await run()).toEqual({ tipo: "aplicada", estado: "em_atraso", mudou: true, acao: "avisar" });
    const cas = writes()[0]!;
    expect(argumentos(cas, "update")?.[0]).toMatchObject({
      estado: "em_atraso", vencida_desde: NOW.toISOString(), relida_em: NOW.toISOString(),
      link_de_pagamento: "https://invoice.stripe.com/i/x", ultimo_erro: null,
    });
    expect(filtros(cas)).toEqual([
      ["eq", "organization_id", ORG],
      ["eq", "updated_at", ROW.updated_at],
      ["or", `relida_em.is.null,relida_em.lt."${NOW.toISOString()}"`],
    ]);
    expect(Object.keys(argumentos(cas, "update")?.[0] as object)).not.toContain("plano_agendado_id");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.estado_mudou", organizationId: ORG, metadata: { de: "ativa", para: "em_atraso", status_bruto: "past_due" },
    }));
    expect(sendNotice.mock.calls[0]?.[3]).toBe("https://invoice.stripe.com/i/x");
  });

  it("⭐ #2609 Provider subscription price differing from stored plan price is detected and audited", async () => {
    read.mockResolvedValue(statusLocal({ precoCents: 9990 }));
    expect(await run()).toMatchObject({ tipo: "aplicada" });
    expect(actions()).toContain("cobranca.preco_divergente");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.preco_divergente",
      organizationId: ORG,
      metadata: expect.objectContaining({ plano_id: "plano-a", preco_plano_cents: 4990, preco_provedor_cents: 9990, provedor: "stripe" }),
    }));
  });

  it("#2609 Control: equal provider and plan prices create no audit", async () => {
    read.mockResolvedValue(statusLocal({ precoCents: 4990 }));
    expect(await run()).toMatchObject({ tipo: "aplicada" });
    expect(actions()).not.toContain("cobranca.preco_divergente");
  });

  it("⭐ A read older than the applied one is discarded without audit or dunning", async () => {
    m.casPerdidos = 2;
    read.mockResolvedValue(statusLocal({ emAtraso: true }));
    expect(await run()).toEqual({ tipo: "descartada" });
    expect(h.audit).not.toHaveBeenCalled();
    expect(database.rpcs).toEqual([]);
  });

  it("⭐ Another writer changing the row during plan change triggers reread and recalculation without erasing plano_agendado_id", async () => {
    m.casPerdidos = 1;
    m.aoPerder = () => {
      m.linha = { ...m.linha!, plano_agendado_id: "plano-b", updated_at: has(0.5) };
    };
    expect(await run()).toMatchObject({ tipo: "aplicada" });
    const second = writes()[1]!;
    expect(filtros(second)).toContainEqual(["eq", "updated_at", has(0.5)]);
    expect(Object.keys(argumentos(second, "update")?.[0] as object)).not.toContain("plano_agendado_id");
    expect(m.linha?.plano_agendado_id).toBe("plano-b");
  });

  it("⭐ Publication removing the provider discards the old-key read and preserves trial state", async () => {
    m.casPerdidos = 1;
    m.aoPerder = () => {
      m.linha = { ...m.linha!, provedor: null, provedor_cliente_id: null, provedor_assinatura_id: null, estado: "trial", relida_em: null, updated_at: has(0.5) };
    };
    expect(await run()).toEqual({ tipo: "descartada" });
    expect(m.linha?.estado).toBe("trial");
    expect(writes()).toHaveLength(1);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("⭐ Provider outage saves only the error and preserves state", async () => {
    read.mockRejectedValue(new ErroDoProvedor(503, "api_error", true));
    expect(await run()).toEqual({ tipo: "falhou", erro: "provedor_fora", transitorio: true });
    expect(Object.keys(argumentos(writes()[0]!, "update")?.[0] as object).sort()).toEqual(["ultimo_erro", "ultimo_erro_em"]);
    expect(database.rpcs).toEqual([]);
  });

  it("⭐ A customer absent from the new key's account becomes leitura_invalida with state intact", async () => {
    read.mockRejectedValue(new ErroDoProvedor(404, "resource_missing", false));
    expect(await run()).toEqual({ tipo: "falhou", erro: "leitura_invalida", transitorio: false });
    expect(argumentos(writes()[0]!, "update")?.[0]).toEqual({ ultimo_erro: "leitura_invalida", ultimo_erro_em: NOW.toISOString() });
  });

  it("Payment restores active state, closes center dunning notices and reactivates billing suspension", async () => {
    m.linha = { ...ROW, estado: "em_atraso", vencida_desde: has(240), ultimo_aviso: "suspensa", ultimo_aviso_em: has(24) };
    m.org = { ...m.org, status: "suspended", suspended_kind: "cobranca" };
    expect(await run()).toMatchObject({ tipo: "aplicada", estado: "ativa", acao: "reativar" });
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({ ultimo_aviso: null, ultimo_aviso_em: null, vencida_desde: null });
    const closed = database.cadeias.find((c) => c.tabela === "agent_inbox_items");
    expect(filtros(closed!)).toEqual([["eq", "organization_id", ORG], ["eq", "kind", "cobranca"], ["is", "ref_kind", null], ["eq", "status", "open"]]);
    expect(rpcs("fn_reativar_organizacao")[0]?.args).toEqual({ p_org: ORG, p_kind_exigido: "cobranca", p_ator: null });
    expect(actions()).toEqual(["cobranca.estado_mudou", "cobranca.org_reativada"]);
    expect(h.invalidateOrganization).toHaveBeenCalledWith(ORG);
  });

  it("Past limit with 49 h final notice and fresh read suspends, records suspension and audits", async () => {
    m.linha = { ...ROW, estado: "em_atraso", vencida_desde: has(24 * 8), ultimo_aviso: "suspende_em_breve", ultimo_aviso_em: has(49) };
    read.mockResolvedValue(statusLocal({ emAtraso: true, statusBruto: "past_due" }));
    expect(await run()).toMatchObject({ acao: "suspender" });
    expect(rpcs("fn_cobranca_suspender_se_devendo")[0]?.args).toEqual({ p_org: ORG, p_motivo: "Non-payment" });
    expect(rpcs("fn_suspender_organizacao")).toEqual([]);
    expect(rpcs("fn_cobranca_registrar_aviso")[0]?.args).toMatchObject({ p_aviso: "suspensa", p_severidade: "critical" });
    expect(actions()).toContain("cobranca.org_suspensa");
    expect(h.invalidateOrganization).toHaveBeenCalledWith(ORG);
  });

  it("⭐ Payment between decision and suspension causes SQL rejection without suspension, audit or email", async () => {
    m.linha = { ...ROW, estado: "em_atraso", vencida_desde: has(24 * 8), ultimo_aviso: "suspende_em_breve", ultimo_aviso_em: has(49) };
    m.suspensaoAceita = false;
    read.mockResolvedValue(statusLocal({ emAtraso: true, statusBruto: "past_due" }));
    expect(await run()).toMatchObject({ acao: "nada" });
    expect(actions()).not.toContain("cobranca.org_suspensa");
    expect(rpcs("fn_cobranca_registrar_aviso")).toEqual([]);
    expect(sendNotice).not.toHaveBeenCalled();
  });

  it("A redacted organization with a live subscription cancels once at the provider and marks cancela_no_fim", async () => {
    m.org = { ...m.org, status: "redacted", suspended_kind: null };
    expect(await run()).toMatchObject({ acao: "cancelar_no_provedor" });
    expect(cancelInEnd).toHaveBeenCalledWith("sub_1");
    expect(argumentos(writes().at(-1)!, "update")?.[0]).toMatchObject({ cancela_no_fim: true });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.assinatura_cancelada", metadata: { motivo: "org_redigida" } }));
  });

  it("A scheduled plan taking effect during reading is audited as applied", async () => {
    m.linha = { ...ROW, plano_agendado_id: "plano-b", proximo_vencimento: "2026-10-11T00:00:00.000Z" };
    read.mockResolvedValue(statusLocal({ proximoVencimento: new Date("2026-11-11T00:00:00Z") }));
    await run();
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.plano_trocado", metadata: { de: "plano-a", para: "plano-b", quando: "aplicado" },
    }));
  });

  it("A notice already issued by another process returns false and sends no email", async () => {
    m.avisoGanho = false;
    read.mockResolvedValue(statusLocal({ emAtraso: true }));
    expect(await run()).toMatchObject({ acao: "nada" });
    expect(sendNotice).not.toHaveBeenCalled();
  });
  it("⭐ Checkout in progress with linkless live reservation is NOT cleared by reading; checkout phase 3 closes it", async () => {
    m.linha = { ...ROW, checkout_url: null, checkout_expira_em: new Date(NOW.getTime() + 2 * 60_000).toISOString() };
    read.mockResolvedValue(statusLocal({ assinaturasVivas: 1 }));
    await run();
    const fieldsLocal = argumentos(writes()[0]!, "update")?.[0] as Record<string, unknown>;
    expect(Object.keys(fieldsLocal)).not.toContain("checkout_expira_em");
    expect(Object.keys(fieldsLocal)).not.toContain("checkout_url");
  });

  it("An existing checkout link with a live subscription is cleared because it has been used", async () => {
    m.linha = { ...ROW, checkout_url: "https://checkout.example.com/x", checkout_expira_em: new Date(NOW.getTime() + 60 * 60_000).toISOString() };
    read.mockResolvedValue(statusLocal({ assinaturasVivas: 1 }));
    await run();
    expect(argumentos(writes()[0]!, "update")?.[0]).toMatchObject({ checkout_url: null, checkout_expira_em: null });
  });

  it("⭐ A terminated subscription's scheduled plan is removed while the current plan remains", async () => {
    m.linha = { ...ROW, plano_agendado_id: "plano-b" };
    read.mockResolvedValue(statusLocal({ cancelada: true, existe: false, assinaturasVivas: 0, statusBruto: "canceled" }));
    await run();
    const fieldsLocal2 = argumentos(writes()[0]!, "update")?.[0] as Record<string, unknown>;
    expect(fieldsLocal2).toMatchObject({ estado: "cancelada", plano_agendado_id: null });
    expect(Object.keys(fieldsLocal2)).not.toContain("plano_id");
    expect(actions()).not.toContain("cobranca.plano_trocado");
  });
});

describe("Synchronization — prorated upgrade", () => {
  const readPayment = vi.fn<AdaptadorDeCobranca["lerPagamentoProporcional"]>();
  const switchPlan = vi.fn<AdaptadorDeCobranca["trocarPlano"]>();
  const expire = vi.fn<AdaptadorDeCobranca["expirarSessao"]>();
  const depsOfUpgrade = (): DependenciasDaCobranca => ({
    ...deps(),
    adaptador: () => ({ lerSituacao: read, cancelarNoFim: cancelInEnd, lerPagamentoProporcional: readPayment, trocarPlano: switchPlan, expirarSessao: expire } as unknown as AdaptadorDeCobranca),
  });
  const runUpgrade = () => sincronizar(database.cliente as never, ORG, depsOfUpgrade());

  beforeEach(() => {
    m.linha = {
      ...ROW, troca_id: "troca-1", troca_status: "aguardando_pagamento", troca_pagamento_ref: "cs_1",
      plano_troca_pendente_id: "plano-b", pagamento_inicial_pendente: false,
      troca_reserva_ate: "2026-11-01T00:00:00.000Z",
    };
    m.plano = { id: "plano-b", nome: "Professional", preco_cents: 9990, intervalo: "mes" };
  });

  it("⭐ Pending payment does NOT change the plan or provider price and creates no plan-change audit", async () => {
    readPayment.mockResolvedValue("pendente");
    await runUpgrade();
    expect(readPayment).toHaveBeenCalledWith("cs_1");
    expect(switchPlan).not.toHaveBeenCalled();
    for (const c of writes()) expect(argumentos(c, "update")?.[0]).not.toHaveProperty("plano_id", "plano-b");
    expect(m.linha).toMatchObject({ plano_id: "plano-a", troca_status: "aguardando_pagamento", plano_troca_pendente_id: "plano-b" });
    expect(actions()).not.toContain("cobranca.plano_trocado");
  });

  it("Paid: changes provider price, applies the new plan and audits — positive control", async () => {
    readPayment.mockResolvedValue("pago");
    await runUpgrade();
    expect(switchPlan).toHaveBeenCalledWith({ assinaturaRef: "sub_1", plano: { id: "plano-b", nome: "Professional", precoCents: 9990, intervalo: "mes" } });
    expect(m.linha).toMatchObject({ plano_id: "plano-b", troca_status: null, plano_troca_pendente_id: null });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.plano_trocado", metadata: { de: "plano-a", para: "plano-b", quando: "upgrade_proporcional_pago" },
    }));
  });
  it("⭐ Unpaid past-deadline charges expire at the provider and leave the row, neither payable nor blocking the next change", async () => {
    m.linha = { ...m.linha!, troca_reserva_ate: has(1) };
    readPayment.mockResolvedValue("pendente");
    await runUpgrade();
    expect(expire).toHaveBeenCalledWith("cs_1");
    expect(switchPlan).not.toHaveBeenCalled();
    expect(m.linha).toMatchObject({ plano_id: "plano-a", troca_id: null, troca_status: null, troca_pagamento_ref: null });
  });

  it("Control: unpaid within deadline leaves the charge live", async () => {
    readPayment.mockResolvedValue("pendente");
    await runUpgrade();
    expect(expire).not.toHaveBeenCalled();
    expect(m.linha).toMatchObject({ troca_id: "troca-1", troca_status: "aguardando_pagamento" });
  });

  it("Expired without provider expiration confirmation does NOT forget the still-payable charge", async () => {
    m.linha = { ...m.linha!, troca_reserva_ate: has(1) };
    readPayment.mockResolvedValue("pendente");
    expire.mockRejectedValueOnce(new ErroDoProvedor(503, "api_error", true));
    await runUpgrade();
    expect(m.linha).toMatchObject({ troca_id: "troca-1", troca_status: "aguardando_pagamento" });
  });

  it("⭐ Payment AFTER deadline schedules the plan for the next paid charge because the calculated period has ended", async () => {
    m.linha = { ...m.linha!, troca_reserva_ate: has(1) };
    readPayment.mockResolvedValue("pago");
    await runUpgrade();
    expect(switchPlan).toHaveBeenCalledOnce();
    expect(m.linha).toMatchObject({ plano_id: "plano-a", plano_agendado_id: "plano-b", troca_id: null });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.plano_trocado", metadata: { de: "plano-a", para: "plano-b", quando: "upgrade_proporcional_pago_fora_do_prazo" },
    }));
  });

  it("⭐ Paid adjustment with definitive price-change rejection still applies the paid plan and audits rejection", async () => {
    readPayment.mockResolvedValue("pago");
    switchPlan.mockRejectedValueOnce(new ErroDoProvedor(400, "resource_missing", false));
    await runUpgrade();
    expect(m.linha).toMatchObject({ plano_id: "plano-b", troca_id: null });
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "cobranca.plano_trocado", metadata: expect.objectContaining({ preco_no_provedor: "recusado" }),
    }));
  });

  it("Paid with provider outage applies nothing now and retries on the next read", async () => {
    readPayment.mockResolvedValue("pago");
    switchPlan.mockRejectedValueOnce(new ErroDoProvedor(503, "api_error", true));
    await runUpgrade();
    expect(m.linha).toMatchObject({ plano_id: "plano-a", troca_id: "troca-1", troca_status: "aguardando_pagamento" });
  });
});

describe("Synchronization — paid entry with no trial days", () => {
  beforeEach(() => {
    m.linha = { ...ROW, estado: "trial", trial_ate: has(2), proximo_vencimento: null, pagamento_inicial_pendente: true, assinaturas_vivas: 0 };
    m.org = { ...m.org, status: "suspended", suspended_kind: "cobranca" };
  });

  it("⭐ Without provider-confirmed payment, remains suspended with entry pending", async () => {
    read.mockResolvedValue(statusLocal({ existe: false, jaPagou: false, assinaturasVivas: 1, proximoVencimento: null, statusBruto: "ACTIVE:sem_pagamento" }));
    const r = await run();
    expect(r).not.toMatchObject({ acao: "reativar" });
    expect(rpcs("fn_reativar_organizacao")).toEqual([]);
    for (const c of writes()) expect(argumentos(c, "update")?.[0]).not.toHaveProperty("pagamento_inicial_pendente");
    expect(m.linha).toMatchObject({ pagamento_inicial_pendente: true });
  });

  it("Customers awaiting entry get no delinquency suspension notice", async () => {
    read.mockResolvedValue(statusLocal({ existe: false, jaPagou: false, assinaturasVivas: 1, proximoVencimento: null, statusBruto: "ACTIVE:sem_pagamento" }));
    await run();
    expect(rpcs("fn_cobranca_registrar_aviso")).toEqual([]);
    expect(sendNotice).not.toHaveBeenCalled();
  });

  it("Confirmed payment clears pending entry and restores access", async () => {
    read.mockResolvedValue(statusLocal());
    expect(await run()).toMatchObject({ tipo: "aplicada", estado: "ativa", acao: "reativar" });
    expect(rpcs("fn_reativar_organizacao")[0]?.args).toEqual({ p_org: ORG, p_kind_exigido: "cobranca", p_ator: null });
    expect(m.linha).toMatchObject({ pagamento_inicial_pendente: false, estado: "ativa" });
  });

  it("Without a provider or payment, dunning does not reactivate", async () => {
    m.linha = { ...m.linha, provedor: null, provedor_cliente_id: null, provedor_assinatura_id: null, relida_em: null };
    const r = await run();
    expect(r).toMatchObject({ tipo: "sem_provedor" });
    expect(r).not.toMatchObject({ acao: "reativar" });
    expect(rpcs("fn_reativar_organizacao")).toEqual([]);
  });
});

describe("A pending first payment is not delinquency", () => {
  it("Providerless cron/retry preserves blocking without notice or debt changes", async () => {
    m.linha = { ...ROW, estado: "trial", pagamento_inicial_pendente: true, periodo_pago_desde: null,
      provedor: null, provedor_cliente_id: null, provedor_assinatura_id: null, assinaturas_vivas: 0, trial_ate: has(1) };
    m.org = { ...m.org, status: "suspended", suspended_kind: "cobranca" };
    await run(); await run();
    expect(sendNotice).not.toHaveBeenCalled();
    expect(rpcs("fn_cobranca_registrar_aviso")).toEqual([]);
    expect(rpcs("fn_reativar_organizacao")).toEqual([]);
    expect(m.linha.estado).toBe("trial");
  });
  it("Registration with a pending Asaas invoice also sends no retry reminders", async () => {
    m.linha = { ...ROW, estado: "em_atraso", pagamento_inicial_pendente: true, periodo_pago_desde: null,
      trial_ate: has(1), vencida_desde: has(1), ultimo_aviso: null, ultimo_aviso_em: null };
    m.org = { ...m.org, status: "suspended", suspended_kind: "cobranca" };
    read.mockResolvedValue(statusLocal({ existe: false, jaPagou: false, emAtraso: false, periodoPagoDesde: null }));
    await run(); await run();
    expect(sendNotice).not.toHaveBeenCalled();
    expect(rpcs("fn_cobranca_registrar_aviso")).toEqual([]);
    expect(rpcs("fn_reativar_organizacao")).toEqual([]);
  });
});

it("Real suspended delinquency sends once when deduplication grants the notice", async () => {
  m.linha = { ...ROW, estado: "em_atraso", pagamento_inicial_pendente: false, periodo_pago_desde: has(24 * 40),
    provedor: null, provedor_cliente_id: null, vencida_desde: has(24 * 10), ultimo_aviso: null, ultimo_aviso_em: null };
  m.org = { ...m.org, status: "suspended", suspended_kind: "cobranca" };
  await run(); m.avisoGanho = false; await run();
  expect(sendNotice).toHaveBeenCalledOnce();
  expect(rpcs("fn_cobranca_registrar_aviso")).toHaveLength(2);
  expect(rpcs("fn_reativar_organizacao")).toEqual([]);
});
