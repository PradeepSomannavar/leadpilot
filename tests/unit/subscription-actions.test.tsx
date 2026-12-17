import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), abrir: vi.fn(), showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh, push: h.push, replace: h.replace }) }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));
vi.mock("@/lib/billing/navigate", () => ({ openInBrowser: h.abrir }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: h.showApiError }));

import { ApiError } from "@/lib/api/types";
import { SubscriptionActions, type ActionProps } from "@/components/billing/SubscriptionActions";
import { SubscriptionPanel } from "@/components/billing/SubscriptionDashboard";
import type { DashboardData } from "@/lib/billing/dashboard";

const PLAN = { id: "plano-a", nome: "Essencial", preco_cents: 4990, moeda: "BRL", intervalo: "mes", max_assentos: null, max_canais: null, teto_ia_usd_cents: null };
const PRO = { id: "plano-b", nome: "Professional", preco_cents: 9990, moeda: "BRL", intervalo: "mes", max_assentos: 3, max_canais: 5, teto_ia_usd_cents: 1000 };
const BASE: NonNullable<DashboardData["assinatura"]> = {
  estado: "ativa", trial_ate: null, prazo_extra_ate: null, proximo_vencimento: "2026-11-01T12:00:00Z", vencida_desde: null,
  cancela_no_fim: false, modo: "teste", provedor: "stripe", link_de_pagamento: null, assinaturas_vivas: 1, plano_agendado: null,
  periodo_pago_desde: "2026-10-01T12:00:00Z", troca_pagamento_url: null, troca_status: null, pagamento_inicial_pendente: false,
};
const panel = (a: Partial<typeof BASE>): DashboardData => ({
  assinatura: { ...BASE, ...a }, plano: PLAN, uso: { assentos: 1, canais: 1 }, gastoIaUsdCents: 0, planosParaTroca: [PRO], fuso: null,
  checkout: { provedor: "stripe", documentoDoCadastro: null },
});
const actions = (p: Partial<ActionProps> = {}): ActionProps => ({
  estado: "ativa", temProvedor: true, assinaturasVivas: 1, linkDePagamento: null, cancelaNoFim: false,
  planosParaTroca: [PRO], planoAtual: PLAN, periodoPagoDesde: "2026-10-01T12:00:00Z", proximoVencimento: "2026-11-01T12:00:00Z",
  trocaPagamentoUrl: null, trocaStatus: null, instanteCalculo: "2026-10-13T12:00:00Z", voltouDoCheckout: false, noHub: false, provedor: "stripe", documentoDoCadastro: null, ...p,
});

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("situations, in sentences", () => {
  it.each([
    [{ estado: "trial" as const, trial_ate: "2026-10-20T12:00:00Z", assinaturas_vivas: 1 }, /^Free trial until 10\/20\/26 · 1st charge scheduled$/],
    [{ estado: "em_atraso" as const, vencida_desde: "2026-10-05T12:00:00Z" }, /^Overdue since 10\/5\/26$/],
    [{ cancela_no_fim: true }, /^Canceled, access until 11\/1\/26$/],
  ])("%j", (a, phrase) => {
    render(<SubscriptionPanel dados={panel(a)} idioma="en" />);
    expect(screen.getByText(phrase)).toBeTruthy();
  });

  it("the scheduled plan appears with the date it is valid", () => {
    render(<SubscriptionPanel dados={panel({ plano_agendado: { id: "plano-b", nome: "Professional" } })} idioma="en" />);
    expect(screen.getByText("New plan starting 11/1/26: Professional")).toBeTruthy();
  });
});

describe("AcoesDaAssinatura", () => {
  it("pending proportional upgrade shows the link and lets you choose another plan (which cancels the adjustment)", () => {
    render(<SubscriptionActions {...actions({ trocaStatus: "aguardando_pagamento", trocaPagamentoUrl: "https://pay.example/upgrade" })} />);
    expect(screen.getByRole("link", { name: "Pay the upgrade adjustment" }).getAttribute("href")).toBe("https://pay.example/upgrade");
    expect(screen.getByText(/Choosing another plan cancels that adjustment\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change plan" })).toBeTruthy();
  });

  it("adjustment still being created: there is no exchange to offer", () => {
    render(<SubscriptionActions {...actions({ trocaStatus: "criando" })} />);
    expect(screen.queryByRole("button", { name: "Change plan" })).toBeNull();
  });

  it("adjustment below the provider's minimum: the screen says 'at next renewal', as the server does", async () => {

    render(<SubscriptionActions {...actions({ instanteCalculo: "2026-11-01T06:00:00Z" })} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Change plan" }));
    expect(screen.getByText(/The prorated adjustment is zero; the new plan takes effect at the next renewal/)).toBeTruthy();
  });

  it("⭐ Subscribe opens provider checkout", async () => {
    h.post.mockResolvedValue({ data: { url: "https://checkout.stripe.com/c/pay/cs_1" } });
    render(<SubscriptionActions {...actions({ estado: "trial", temProvedor: false, assinaturasVivas: 0 })} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(h.abrir).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_1"));
    expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/checkout", {});
  });

  it("⭐ overdue: Pay now is the invoice link, and I've already paid says when it hasn't identified yet", async () => {
    h.post.mockResolvedValue({ data: { estado: "em_atraso", assinaturas_vivas: 1, org_operante: true } });
    render(<SubscriptionActions {...actions({ estado: "em_atraso", linkDePagamento: "https://invoice.stripe.com/i/x" })} />);
    expect(screen.getByRole("link", { name: "Pay now" }).getAttribute("href")).toBe("https://invoice.stripe.com/i/x");
    await userEvent.setup().click(screen.getByRole("button", { name: "I've paid" }));
    expect((await screen.findByRole("status")).textContent).toContain("We haven't detected the payment yet.");
  });

  it("in the hub, the I have already paid that reactivated the company takes it back to the system", async () => {
    h.post.mockResolvedValue({ data: { estado: "ativa", assinaturas_vivas: 1, org_operante: true } });
    render(<SubscriptionActions {...actions({ estado: "em_atraso", noHub: true })} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "I've paid" }));
    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/app"));
  });

  it("⭐ overdue WITHOUT payable invoice (paused / uncollectible without link): Manage payment becomes the main button, with what to do", () => {
    render(<SubscriptionActions {...actions({ estado: "em_atraso", linkDePagamento: null, assinaturasVivas: 1 })} />);
    expect(screen.queryByRole("link", { name: "Pay now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
    expect(screen.getByText(/Update the card in Manage payment:/)).toBeTruthy();
    const buttons = screen.getAllByRole("button").map((b) => b.textContent);
    expect(buttons[0]).toBe("Manage payment");
  });

  it("⭐ link that is not https does not become href: without 'Pay now' and the portal takes over", () => {
    render(<SubscriptionActions {...actions({ estado: "em_atraso", linkDePagamento: "javascript:alert(1)", assinaturasVivas: 1 })} />);
    expect(screen.queryByRole("link", { name: "Pay now" })).toBeNull();
    expect(screen.getByRole("button", { name: "Manage payment" })).toBeTruthy();
  });

  it("free trial that ended without subscription (without provider): there is no 'I've already paid' — the button is Subscribe", () => {
    render(<SubscriptionActions {...actions({ estado: "em_atraso", temProvedor: false, assinaturasVivas: 0 })} />);
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeTruthy();
  });

  it("⭐ in the hub, Sign requests the return through the hub, and the return from the checkout relays and takes to the system when the company returned", async () => {
    h.post.mockResolvedValue({ data: { url: "https://checkout.stripe.com/c/pay/cs_2" } });
    const { unmount } = render(<SubscriptionActions {...actions({ estado: "em_atraso", temProvedor: false, assinaturasVivas: 0, noHub: true })} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/checkout", { volta: "hub" }));
    unmount();
    h.post.mockResolvedValue({ data: { estado: "ativa", assinaturas_vivas: 1, org_operante: true } });
    render(<SubscriptionActions {...actions({ estado: "em_atraso", noHub: true, voltouDoCheckout: true })} />);
    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/app"));
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("⭐ changing plans shows the date on which the new voucher", async () => {
    const u = userEvent.setup();
    h.post.mockResolvedValue({ data: { changed: true, quando: "agendado", plano_id: "plano-a", plano_agendado_id: "plano-b", vale_a_partir_de: "2026-11-01T12:00:00Z" } });
    render(<SubscriptionActions {...actions()} />);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await u.selectOptions(screen.getByLabelText("New plan"), "plano-b");
    await u.click(screen.getByRole("button", { name: "Confirm change" }));
    expect((await screen.findByRole("status")).textContent).toBe("The new plan applies from 11/01.");
    expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/plano", { plano_id: "plano-b" });
  });

  it("canceling asks for confirmation and tells you how long access is valid", async () => {
    const u = userEvent.setup();
    h.post.mockResolvedValue({ data: { changed: true, acesso_ate: "2026-11-01T12:00:00Z" } });
    render(<SubscriptionActions {...actions()} />);
    await u.click(screen.getByRole("button", { name: "Cancel subscription" }));
    expect(h.post).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Confirm cancellation" }));
    expect((await screen.findByRole("status")).textContent).toBe("You keep access until 11/01.");
  });

  it("returned from checkout: rereads it once and gives the message, without repeating the phrase from the panel", async () => {
    h.post.mockResolvedValue({ data: { estado: "trial", assinaturas_vivas: 1, org_operante: true } });
    render(<SubscriptionActions {...actions({ estado: "trial", voltouDoCheckout: true })} />);
    const recado = await screen.findByRole("status");
    expect(recado.textContent).toContain("the first charge goes out at the end of the free trial.");
    expect(recado.textContent).not.toContain("1st charge scheduled");
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.replace).toHaveBeenCalledWith("/app/settings/billing");
  });

  it("⭐ in the hub, dismantle to wait for the checkout to return: no rereading or redirection afterwards", async () => {
    vi.useFakeTimers();
    try {
      h.post.mockResolvedValue({ data: { estado: "em_atraso", assinaturas_vivas: 1, org_operante: false } });
      const { unmount } = render(<SubscriptionActions {...actions({ estado: "em_atraso", voltouDoCheckout: true, noHub: true })} />);
      await vi.advanceTimersByTimeAsync(0);
      expect(h.post).toHaveBeenCalledTimes(1);
      unmount();
      h.post.mockResolvedValue({ data: { estado: "ativa", assinaturas_vivas: 1, org_operante: true } });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(h.post).toHaveBeenCalledTimes(1);
      expect(h.push).not.toHaveBeenCalled();
      expect(h.replace).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("⭐ known API error is output via the dictionary (never the raw message from the server); unknown falls into a generic phrase", async () => {
    const user = userEvent.setup();
    h.post.mockRejectedValueOnce(new ApiError(429, "rate_limited", undefined, "req-1", "mensagem crua do servidor"));
    const { unmount } = render(<SubscriptionActions {...actions({ estado: "trial", temProvedor: false, assinaturasVivas: 0 })} />);
    await user.click(screen.getByRole("button", { name: "Subscribe" }));
    expect((await screen.findByRole("status")).textContent).toBe("Too many attempts in a row. Wait a minute and try again.");
    unmount();
    h.post.mockRejectedValueOnce(new ApiError(500, "codigo_que_ninguem_mapeou", undefined, "req-2", "stack interna vazando"));
    render(<SubscriptionActions {...actions({ estado: "trial", temProvedor: false, assinaturasVivas: 0 })} />);
    await user.click(screen.getByRole("button", { name: "Subscribe" }));
    const recado = (await screen.findByRole("status")).textContent;
    expect(recado).toBe("Couldn't complete this right now. Try again.");
    expect(recado).not.toContain("stack interna");
  });
});

describe("Asaas in Plan and billing (PR 3b)", () => {
  const CNPJ = ["11", "222", "333", "0001", "81"].join("");
  const CPF = ["529", "982", "247", "25"].join("");
  const asaasWithoutCustomer = (p: Partial<ActionProps> = {}) =>
    actions({ estado: "trial", temProvedor: false, assinaturasVivas: 0, provedor: "asaas", documentoDoCadastro: CNPJ, ...p });

  it("⭐ Signing requires CPF or CNPJ, pre-filled in the registration form, and sends the document without a mask", async () => {
    h.post.mockResolvedValue({ data: { url: "https://pagamento.example.com/i/abc" } });
    const u = userEvent.setup();
    render(<SubscriptionActions {...asaasWithoutCustomer()} />);
    const field = screen.getByLabelText("Payer's tax ID (CPF or CNPJ)") as HTMLInputElement;
    expect(field.value).toBe(CNPJ);
    await u.clear(field);
    await u.type(field, "529.982.247-25");
    await u.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/checkout", { documento: CPF }));
  });

  it("⭐ in Asaas the invoice opens in a NEW tab and the system is: 'Open the invoice' link, the return message and 'I've already paid'", async () => {
    h.post.mockResolvedValue({ data: { url: "https://pagamento.example.com/i/abc" } });
    render(<SubscriptionActions {...asaasWithoutCustomer()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Subscribe" }));
    const invoice = await screen.findByRole("link", { name: "Open the invoice" });
    expect(invoice.getAttribute("href")).toBe("https://pagamento.example.com/i/abc");
    expect(invoice.getAttribute("target")).toBe("_blank");
    expect(invoice.getAttribute("rel")).toContain("noopener");
    expect(h.abrir).not.toHaveBeenCalled();
    expect(screen.getByText(/After paying, come back here and click I've paid:/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I've paid" })).toBeTruthy();
  });

  it("⭐ wrong check digit: the button does not send and the screen tells you what to check", async () => {
    const u = userEvent.setup();
    render(<SubscriptionActions {...asaasWithoutCustomer({ documentoDoCadastro: null })} />);
    await u.type(screen.getByLabelText("Payer's tax ID (CPF or CNPJ)"), CPF.slice(0, 10) + "6");
    expect(screen.getByText("Check the tax ID (CPF or CNPJ): the digits don't match.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Subscribe" }) as HTMLButtonElement).disabled).toBe(true);
    expect(h.post).not.toHaveBeenCalled();
  });

  it("at the hub, the document goes along with the return through the hub", async () => {
    h.post.mockResolvedValue({ data: { url: "https://pagamento.example.com/i/abc" } });
    render(<SubscriptionActions {...asaasWithoutCustomer({ estado: "em_atraso", noHub: true })} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/checkout", { volta: "hub", documento: CNPJ }));
  });

  it("those who are already Asaas customers (resubscribe) and those who pay for Stripe do not see the field", () => {
    const { unmount } = render(<SubscriptionActions {...actions({ estado: "cancelada", temProvedor: true, assinaturasVivas: 0, provedor: "asaas" })} />);
    expect(screen.queryByLabelText("Payer's tax ID (CPF or CNPJ)")).toBeNull();
    unmount();
    render(<SubscriptionActions {...actions({ estado: "trial", temProvedor: false, assinaturasVivas: 0 })} />);
    expect(screen.queryByLabelText("Payer's tax ID (CPF or CNPJ)")).toBeNull();
  });

  it("⭐ Asaas has no portal: overdue, 'Pay now' and no 'Manage payment' (the billing link is already the payment)", () => {
    render(<SubscriptionActions {...actions({ estado: "em_atraso", provedor: "asaas", linkDePagamento: "https://pagamento.example.com/i/x" })} />);
    expect(screen.getByRole("link", { name: "Pay now" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Manage payment" })).toBeNull();
  });

  it("⭐ up to date with Asaas, the link for the next charge (generated 40 days before) is 'Advance the next monthly payment', never 'Pay now'", () => {
    render(<SubscriptionActions {...actions({ estado: "ativa", provedor: "asaas", linkDePagamento: "https://pagamento.example.com/i/x" })} />);
    expect(screen.getByRole("link", { name: "Pay the next monthly fee early" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Pay now" })).toBeNull();
  });

  it("⭐ free trial on Asaas with the created subscription: 'I've already paid' reread (those who paid for Pix don't wait for cron); on Stripe, no", () => {
    const { unmount } = render(<SubscriptionActions {...actions({ estado: "trial", provedor: "asaas", temProvedor: true, assinaturasVivas: 1 })} />);
    expect(screen.getByRole("button", { name: "I've paid" })).toBeTruthy();
    unmount();
    render(<SubscriptionActions {...actions({ estado: "trial", provedor: "stripe", temProvedor: true, assinaturasVivas: 1 })} />);
    expect(screen.queryByRole("button", { name: "I've paid" })).toBeNull();
  });

  it("⭐ change plans with the period in use still pending: the phrase tells you what to do (pay), don't 'wait'", async () => {
    const u = userEvent.setup();
    h.post.mockRejectedValue(new ApiError(409, "pagamento_do_periodo_pendente", undefined, "r", "x"));
    render(<SubscriptionActions {...actions({ provedor: "asaas" })} />);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await u.selectOptions(screen.getByLabelText("New plan"), "plano-b");
    await u.click(screen.getByRole("button", { name: "Confirm change" }));
    expect((await screen.findByRole("status")).textContent).toBe(
      'The current monthly fee hasn\'t been paid yet. Pay in "Pay now" and change plans after the payment is confirmed (Pix: minutes; bank slip: up to 1 business day).',
    );
  });

  it("⭐ Asaas refused a document with correct digits: the screen says it was the document", async () => {
    h.post.mockRejectedValue(new ApiError(422, "documento_recusado", undefined, "r", "x"));
    render(<SubscriptionActions {...asaasWithoutCustomer()} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Subscribe" }));
    expect((await screen.findByRole("status")).textContent).toBe(
      "The payment provider didn't accept this tax ID (CPF or CNPJ). Check the number or enter another document.",
    );
  });
});
