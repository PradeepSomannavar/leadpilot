import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bancoFalso, filtros, type BancoFalso } from "@/tests/helpers/banco-falso-da-cobranca";
import { createSubscriptionSignupIntent } from "@/lib/cobranca/intencao-assinada";

const h = vi.hoisted(() => ({ banco: undefined as unknown as BancoFalso, role: "admin", support: null as unknown,
  status: "suspended", kind: "cobranca", first: true, paid: false, cancelada: false, intent: true, platformAdmin: false, scope: "full", mfa: vi.fn(), continuation: vi.fn(),
  checkoutUrl: null as string | null, clienteId: null as string | null, falha: null as string | null, warn: vi.fn() }));
const USER = "11111111-1111-4111-8111-111111111111";
let ORG: string;
const PLANO = "33333333-3333-4333-8333-333333333333";
vi.mock("next/navigation", () => ({ redirect: (p: string) => { throw new Error(`REDIRECT:${p}`); } }));
vi.mock("@/lib/auth/server", () => ({ requireAuth: async () => ({ id: USER, idioma: "pt-BR", support: h.support, is_platform_admin: h.platformAdmin, platform_admin_scope: h.scope }),
  activeOrganizationWithoutGate: async () => ({ orgId: ORG, role: h.role, name: "Empresa de teste" }), requireMfaProof: h.mfa }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: async () => true }));
vi.mock("@/lib/cobranca/configuracao", () => ({ installationProvider: async () => "asaas" }));
vi.mock("@/app/actions/auth/signOut", () => ({ signOut: vi.fn() }));
vi.mock("@/lib/branding/saida", () => ({ supportEmail: async () => "suporte@revenda.test" }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/components/cobranca/ContinuarPagamento", () => ({ ContinuarPagamento: (p: unknown) => { h.continuation(p); return <div data-testid="continuar" />; } }));
import Page from "./page";
beforeEach(() => {
  vi.clearAllMocks(); h.role = "admin"; h.support = null; h.status = "suspended"; h.kind = "cobranca"; h.first = true; h.paid = false; h.intent = true;
  h.platformAdmin = false; h.scope = "full";
  h.cancelada = false; h.checkoutUrl = null; h.clienteId = null; h.falha = null;
  vi.stubEnv("INTERNAL_SECRET", "segredo-controlado-so-para-qa");
  const recibo = createSubscriptionSignupIntent(USER, PLANO, Date.now() - 1000)!;
  ORG = recibo.organization_id;
  h.banco = bancoFalso((q) => q.tabela === h.falha ? { data: null, error: { code: "57014", message: "timeout" } } : ({ data: q.tabela === "organizations"
    ? { status: h.status, suspended_kind: h.kind, cnpj: null, created_by: USER, created_at: new Date().toISOString() }
    : q.tabela === "cobranca_assinaturas"
      ? { plano_id: PLANO, estado: h.cancelada ? "cancelada" : h.paid ? "ativa" : "trial", pagamento_inicial_pendente: h.first, periodo_pago_desde: h.paid ? new Date().toISOString() : null, provedor: null, provedor_cliente_id: h.clienteId, checkout_url: h.checkoutUrl }
      : q.tabela === "cobranca_planos"
        ? { id: PLANO, nome: "Plano anual", preco_cents: 1152000, moeda: "BRL", intervalo: "ano" }
        : h.intent ? [{ id: ORG, created_at: new Date(Date.now() - 1000).toISOString(), metadata: { contratacao: recibo } }] : null }));
});
const montar = async (params = {}) => render(await Page({ searchParams: Promise.resolve(params) }));
describe("first payment experience", () => {
  it("confirmation reaches annual-plan payment without a suspended account or writes on GET", async () => {
    await montar();
    expect(screen.getByRole("heading", { name: "Continue your subscription" })).toBeVisible();
    expect(screen.getByText(/11\.520,00.*pagamento anual de uma vez/)).toBeVisible();
    expect(screen.queryByText("Account suspended")).not.toBeInTheDocument();
    expect(h.continuation).toHaveBeenCalledWith(expect.objectContaining({ temIntencao: true, automatico: true, provedor: "asaas" }));
    expect(h.mfa).toHaveBeenCalledTimes(1);
    expect(h.banco.cadeias.every(q => q.passos.every(s => !["insert", "update", "delete"].includes(s.metodo)))).toBe(true);
    for (const q of h.banco.cadeias.filter(q => q.tabela === "cobranca_assinaturas")) expect(filtros(q)).toContainEqual(["eq", "organization_id", ORG]);
  });
  it.each([{ retomar: "1" }, { voltou: "1" }])("returning from the gateway does not reopen payment in a loop (%j)", async (params) => {
    await montar(params);
    expect(h.continuation).toHaveBeenCalledWith(expect.objectContaining({ automatico: false }));
  });
  it.each([
    ["fatura já gerada", () => { h.checkoutUrl = "https://pagamento.example.test/fatura"; }],
    ["cliente já criado no provedor", () => { h.clienteId = "cus_000000"; }],
  ])("%s: visiting does not automatically reopen checkout", async (_nome, preparar) => {
    preparar(); await montar();
    expect(h.continuation).toHaveBeenCalledWith(expect.objectContaining({ temIntencao: true, automatico: false }));
  });
  it.each(["organizations", "cobranca_assinaturas", "cobranca_planos"])(
    "failed reading of %s does not crash the screen: no continuation, retry and support available, and logged",
    async (tabela) => {
      h.falha = tabela; await montar();
      expect(screen.getByRole("alert")).toHaveTextContent("We couldn't load your subscription right now.");
      expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute("href", "/cobranca/contratar");
      expect(screen.getByRole("link", { name: "suporte@revenda.test" })).toHaveAttribute("href", "mailto:suporte@revenda.test");
      expect(h.continuation).not.toHaveBeenCalled();
      expect(h.warn).toHaveBeenCalledWith("cobranca.contratar.leitura_indisponivel", expect.objectContaining({ organizationId: ORG }));
    },
  );
  it("failed intent reading leaves only manual continuation with support and logs it", async () => {
    h.falha = "api_audit_log"; await montar();
    expect(h.continuation).toHaveBeenCalledWith(expect.objectContaining({ temIntencao: false, automatico: false }));
    expect(screen.getByRole("link", { name: "suporte@revenda.test" })).toBeVisible();
    expect(h.warn).toHaveBeenCalledWith("cobranca.contratar.leitura_indisponivel", expect.objectContaining({ motivo: "intencao" }));
  });
  it("an existing account without an audited intent offers only manual continuation", async () => {
    h.intent = false; await montar();
    expect(h.continuation).toHaveBeenCalledWith(expect.objectContaining({ temIntencao: false, automatico: false }));
  });
  it("cancellation prevents new automatic checkout even with a still-valid receipt", async () => {
    h.cancelada = true; await montar();
    expect(h.continuation).toHaveBeenCalledWith(expect.objectContaining({ cancelada: true, temIntencao: false, automatico: false }));
  });
  it.each(["agent", "viewer"])("%s gains no financial authority", async role => {
    h.role = role; await expect(montar()).rejects.toThrow("REDIRECT:/account-suspended");
    expect(h.continuation).not.toHaveBeenCalled();
  });
  it("support does not start a subscription on the customer's behalf", async () => {
    h.support = {}; await expect(montar()).rejects.toThrow("REDIRECT:/account-suspended");
  });
  it("a full platform owner outside the admin role uses the same MFA gate without returning to the hub", async () => {
    h.platformAdmin = true; h.role = "agent"; await montar();
    expect(h.continuation).toHaveBeenCalled();
    expect(h.mfa).toHaveBeenCalledTimes(1);
  });
  it("read-only platform access without the admin role preserves the hub", async () => {
    h.platformAdmin = true; h.scope = "read_only"; h.role = "agent";
    await expect(montar()).rejects.toThrow("REDIRECT:/account-suspended");
  });
  it("full authority in support mode still cannot subscribe", async () => {
    h.platformAdmin = true; h.role = "agent"; h.support = {};
    await expect(montar()).rejects.toThrow("REDIRECT:/account-suspended");
  });
  it("administrative suspension preserves the hub and administrator authority", async () => {
    h.kind = "administrativa"; await expect(montar()).rejects.toThrow("REDIRECT:/account-suspended");
  });
  it("subsequent delinquency is not labeled a first purchase", async () => {
    h.first = false; await expect(montar()).rejects.toThrow("REDIRECT:/account-suspended");
  });
  it("an operating organization goes to first steps without creating another payment", async () => {
    h.status = "active"; h.paid = true; await expect(montar()).rejects.toThrow("REDIRECT:/onboarding/welcome");
    expect(h.continuation).not.toHaveBeenCalled();
  });
});
