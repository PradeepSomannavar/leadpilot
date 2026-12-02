import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), refresh: vi.fn(), showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post, patch: h.patch } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: h.showApiError }));

import { ConexaoDaCobranca } from "@/app/admin/(protected)/cobranca/_conexao";
import { ReguaDaCobranca } from "@/app/admin/(protected)/cobranca/_regua";
import { FaixaDoModoDeTeste, VisaoGeral } from "@/app/admin/(protected)/cobranca/_visao-geral";
import { CopiarLinkDePagamento } from "@/components/admin/cobranca/CopiarLinkDePagamento";
import { ApiError } from "@/lib/api/types";
import { montarChecklist, type DadosDaVisaoGeral } from "@/lib/cobranca/visao-geral";

const KEY = ["sk", "test", "51HtelaDeConexao0042"].join("_");
const KEY_ASAAS = "$" + ["aact", "hmlg", "000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6Oj0042"].join("_");
const EMPTY: DadosDaVisaoGeral = {
  provedor: null, modo: null, chaveLast4: null, urlDoWebhook: "https://crm.exemplo.com/api/v1/webhooks/cobranca/stripe",
  ultimoAvisoEm: null, ultimaLeituraEm: null, compraConcluida: false, emailPronto: false, planoDoCadastro: false,
  problemas: { credencialInvalida: 0, cobrancaDupla: 0, pagouCancelada: 0, avisosComErro: 0, avisosRecusados: 0 },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.post.mockResolvedValue({ data: { modo: "teste", webhook: "automatico", publicadas: 0 } });
  h.patch.mockResolvedValue({ data: { tolerancia_dias: 10 } });
});
afterEach(cleanup);

describe("Connection", () => {
  it("⭐ sends the provider and the key entered, and clears the field afterwards", async () => {
    const u = userEvent.setup();
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={EMPTY.urlDoWebhook} />);
    await u.type(screen.getByLabelText("Secret key"), KEY);
    await u.click(screen.getByRole("button", { name: "Test and connect" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/admin/cobranca/conexao", { provedor: "stripe", chave: KEY }));
    expect((screen.getByLabelText("Secret key") as HTMLInputElement).value).toBe("");
    expect(h.refresh).toHaveBeenCalled();
  });

  it("⭐ post asks for confirmation saying how many companies return to the free trial, and resends confirmed", async () => {
    const u = userEvent.setup();
    h.post.mockRejectedValueOnce(new ApiError(409, "publicacao_requer_confirmacao", { assinaturas_de_teste: 2 }, "r", "x"));
    render(<ConexaoDaCobranca provedor="stripe" modo="teste" last4="0042" urlDoWebhook={EMPTY.urlDoWebhook} />);
    await u.type(screen.getByLabelText("Secret key"), KEY.replace("test", "live"));
    await u.click(screen.getByRole("button", { name: "Test and connect" }));
    expect((await screen.findByRole("alert")).textContent).toContain("2 companies subscribed in test mode.");
    await u.click(screen.getByRole("button", { name: "Go live anyway" }));
    await waitFor(() => expect(h.post).toHaveBeenLastCalledWith("/api/v1/admin/cobranca/conexao", expect.objectContaining({ confirmar_publicacao: true })));
  });

  it("shows the mode seal and only the last 4 of the key", () => {
    render(<ConexaoDaCobranca provedor="stripe" modo="teste" last4="0042" urlDoWebhook={EMPTY.urlDoWebhook} />);
    expect(screen.getByText("TEST MODE")).toBeTruthy();
    expect(screen.getByText(/…0042/)).toBeTruthy();
  });

  it("⭐ without public https address: tells you BEFORE clicking what to do, and the button is turned off", async () => {
    const u = userEvent.setup();
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Stripe only sends payment notifications to a public https address (e.g.:");
    await u.type(screen.getByLabelText("Secret key"), KEY);
    expect((screen.getByRole("button", { name: "Test and connect" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Dunning schedule", () => {
  it("saves tolerance and shows timeline with days", async () => {
    const u = userEvent.setup();
    render(<ReguaDaCobranca tolerancia={7} />);
    expect(screen.getByText(/Day 5:/)).toBeTruthy();

    expect(screen.getByText(/A free trial that ends without payment doesn't wait for it/)).toBeTruthy();
    const field = screen.getByLabelText("Grace days");
    await u.clear(field);
    await u.type(field, "10");
    expect(screen.getByText(/Day 8:/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Save dunning schedule" }));
    await waitFor(() => expect(h.patch).toHaveBeenCalledWith("/api/v1/admin/cobranca/regua", { tolerancia_dias: 10 }));
  });
});

describe("Overview", () => {
  it("⭐ each step of the checklist tells you if it is done, and the next one leads to whoever did it", () => {
    const { container } = render(<VisaoGeral dados={EMPTY} checklist={montarChecklist(EMPTY)} idioma="en" agora={new Date("2026-10-10T12:00:00Z")} />);
    expect(container.querySelector('[data-passo="chave"]')?.getAttribute("data-feito")).toBe("false");
    expect(screen.getByRole("link", { name: "Do it now" }).getAttribute("href")).toBe("/admin/cobranca?aba=conexao");
    expect(screen.queryByText(/duas assinaturas ativas/)).toBeNull();
  });

  it("owner's problems only appear when they exist", () => {
    const withProblem = { ...EMPTY, problemas: { ...EMPTY.problemas, cobrancaDupla: 2 } };
    render(<VisaoGeral dados={withProblem} checklist={montarChecklist(withProblem)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/2 customers with two active subscriptions\./)).toBeTruthy();
  });

  it("⭐ notices refused by signature become a problem with what to do (secret exchanged does not remain silent)", () => {
    const refused = { ...EMPTY, problemas: { ...EMPTY.problemas, avisosRecusados: 4 } };
    render(<VisaoGeral dados={refused} checklist={montarChecklist(refused)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/4 payment notifications rejected in the last 24 h:/)).toBeTruthy();
  });

  it("a problem only speaks in the singular, without '(s)'", () => {
    const one = { ...EMPTY, problemas: { ...EMPTY.problemas, cobrancaDupla: 1 } };
    render(<VisaoGeral dados={one} checklist={montarChecklist(one)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/^1 customer with two active subscriptions\./)).toBeTruthy();
  });

  it("⭐ in test mode, the banner says that real companies do not pay yet; in production, add", () => {
    const { rerender } = render(<FaixaDoModoDeTeste modo="teste" idioma="en" />);
    expect(screen.getByRole("alert").textContent).toContain("your real companies can't pay yet.");
    rerender(<FaixaDoModoDeTeste modo="producao" idioma="en" />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Clients", () => {
  it("⭐ copy the payment link and put the link in the clipboard (the dealer sends it via WhatsApp)", async () => {
    const u = userEvent.setup();
    render(<CopiarLinkDePagamento link="https://invoice.stripe.com/i/x" />);
    await u.click(screen.getByRole("button", { name: "Copy payment link" }));
    expect(await navigator.clipboard.readText()).toBe("https://invoice.stripe.com/i/x");
  });
});

describe("Connection to Asaas (PR 3b)", () => {
  it("⭐ the Stripe × Asaas choice has one sentence each, without promising automatic debit on Pix; choosing Asaas changes the label, tip, key example and warning URL", async () => {
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={EMPTY.urlDoWebhook} />);
    expect(screen.getByText(/charges the card automatically every month and accepts bank slips, but doesn't have Pix\./)).toBeTruthy();
    expect(screen.getByText(/every month the customer receives the charge and pays by Pix, bank slip or card:/)).toBeTruthy();
    expect(screen.getByText(/Recommended if your customers are in Brazil\./)).toBeTruthy();
    expect(screen.queryByText(/recorrentes/)).toBeNull();
    await userEvent.setup().selectOptions(screen.getByLabelText("Provider"), "asaas");
    expect((screen.getByLabelText("Asaas API key") as HTMLInputElement).placeholder).toBe("$aact_hmlg_…");
    expect(screen.getByText(/In Asaas: menu Integrations/)).toBeTruthy();
    expect(screen.getByText("https://crm.exemplo.com/api/v1/webhooks/cobranca/asaas")).toBeTruthy();
  });

  it("⭐ Asaas without warnings API: URL, token and events copyable ONCE, and 'Done' closes the step", async () => {
    const TOKEN = ["token", "do", "aviso", "0123456789abcdef"].join("_");
    h.post.mockResolvedValue({
      data: { modo: "teste", webhook: { manual: { url: "https://crm.exemplo.com/api/v1/webhooks/cobranca/asaas", segredo: TOKEN, eventos: ["PAYMENT_CONFIRMED", "PAYMENT_OVERDUE"] } }, publicadas: 0 },
    });
    const u = userEvent.setup();
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={EMPTY.urlDoWebhook} />);
    await u.selectOptions(screen.getByLabelText("Provider"), "asaas");
    await u.type(screen.getByLabelText("Asaas API key"), KEY_ASAAS);
    await u.click(screen.getByRole("button", { name: "Test and connect" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/admin/cobranca/conexao", { provedor: "asaas", chave: KEY_ASAAS }));
    const name = "One step left: register the payment notification in Asaas";
    const step = await screen.findByRole("region", { name: name });
    expect(step.textContent).toContain(TOKEN);

    expect([...step.querySelectorAll("li[data-evento]")].map((li) => li.textContent)).toEqual(["PAYMENT_CONFIRMED", "PAYMENT_OVERDUE"]);

    for (const field of ["API version: v3", "Sync queue enabled: Yes", "Delivery type: Sequential", "If there's already a notification with the address below, edit it and change only the token; if not, click Add and fill it in like this:"]) {
      expect(step.textContent).toContain(field);
    }
    const { toast } = await import("sonner");
    expect(toast.warning).toHaveBeenCalledWith("Connected. One step left: register the notification in Asaas (see below).");
    expect(toast.success).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await navigator.clipboard.readText()).toBe(TOKEN);
    await u.click(screen.getByRole("button", { name: "Done, I've registered it" }));
    expect(screen.queryByRole("region", { name: name })).toBeNull();
  });
});

describe("Overview with Asaas (PR 3b)", () => {
  const ASAAS = { ...EMPTY, provedor: "asaas" as const };

  it("⭐ Asaas declined notices say the warning token is not the system token and how to exchange it, without the word 'subscription'", () => {
    const d = { ...ASAAS, problemas: { ...EMPTY.problemas, avisosRecusados: 3 } };
    render(<VisaoGeral dados={d} checklist={montarChecklist(d)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/^3 Asaas notifications rejected in the last 24 h:/).textContent).toContain("Connect again on the Connection tab; if the notification was registered by hand, replace its token with the new one.");
    expect(screen.queryByText(/a assinatura não confere/)).toBeNull();
  });

  it("notices without company, in Asaas, remind that the account may have other sales (the notice signs all payments for it)", () => {
    const d = { ...ASAAS, problemas: { ...EMPTY.problemas, avisosComErro: 1 } };
    render(<VisaoGeral dados={d} checklist={montarChecklist(d)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/^1 provider notification with no matching company in the last 90 days\./).textContent).toContain("If you use this Asaas account for other sales, these notifications are from those and can be ignored.");
  });

  it("control: at Stripe, the usual phrases", () => {
    const d = { ...EMPTY, provedor: "stripe" as const, problemas: { ...EMPTY.problemas, avisosRecusados: 1, avisosComErro: 1 } };
    render(<VisaoGeral dados={d} checklist={montarChecklist(d)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/the signature doesn't match\./)).toBeTruthy();
    expect(screen.queryByText(/outras vendas/)).toBeNull();
  });
});
