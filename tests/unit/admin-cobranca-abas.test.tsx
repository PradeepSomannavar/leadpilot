/**
 * /admin/cobranca da PR 3a (spec da cobrança §7a, §9): a Visão geral ensina o
 * próximo passo, a Conexão testa a chave e pede confirmação para publicar, e a
 * Régua mostra a linha do tempo que a empresa vai viver.
 */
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

const CHAVE = ["sk", "test", "51HtelaDeConexao0042"].join("_");
const CHAVE_ASAAS = "$" + ["aact", "hmlg", "000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6Oj0042"].join("_");
const VAZIA: DadosDaVisaoGeral = {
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
  it("⭐ envia o provedor e a chave digitada, e limpa o campo depois", async () => {
    const u = userEvent.setup();
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={VAZIA.urlDoWebhook} />);
    await u.type(screen.getByLabelText("Secret key"), CHAVE);
    await u.click(screen.getByRole("button", { name: "Test and connect" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/admin/cobranca/conexao", { provedor: "stripe", chave: CHAVE }));
    expect((screen.getByLabelText("Secret key") as HTMLInputElement).value).toBe("");
    expect(h.refresh).toHaveBeenCalled();
  });

  it("⭐ publicar pede confirmação dizendo quantas empresas voltam ao teste grátis, e reenvia confirmado", async () => {
    const u = userEvent.setup();
    h.post.mockRejectedValueOnce(new ApiError(409, "publicacao_requer_confirmacao", { assinaturas_de_teste: 2 }, "r", "x"));
    render(<ConexaoDaCobranca provedor="stripe" modo="teste" last4="0042" urlDoWebhook={VAZIA.urlDoWebhook} />);
    await u.type(screen.getByLabelText("Secret key"), CHAVE.replace("test", "live"));
    await u.click(screen.getByRole("button", { name: "Test and connect" }));
    expect((await screen.findByRole("alert")).textContent).toContain("2 companies subscribed in test mode.");
    await u.click(screen.getByRole("button", { name: "Go live anyway" }));
    await waitFor(() => expect(h.post).toHaveBeenLastCalledWith("/api/v1/admin/cobranca/conexao", expect.objectContaining({ confirmar_publicacao: true })));
  });

  it("mostra o selo do modo e só os 4 últimos da chave", () => {
    render(<ConexaoDaCobranca provedor="stripe" modo="teste" last4="0042" urlDoWebhook={VAZIA.urlDoWebhook} />);
    expect(screen.getByText("TEST MODE")).toBeTruthy();
    expect(screen.getByText(/…0042/)).toBeTruthy();
  });

  it("⭐ sem endereço https público: avisa ANTES do clique o que fazer, e o botão fica desligado", async () => {
    const u = userEvent.setup();
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={null} />);
    expect(screen.getByRole("alert").textContent).toContain("Stripe only sends payment notifications to a public https address (e.g.:");
    await u.type(screen.getByLabelText("Secret key"), CHAVE);
    expect((screen.getByRole("button", { name: "Test and connect" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Dunning schedule", () => {
  it("salva a tolerância e mostra a linha do tempo com os dias", async () => {
    const u = userEvent.setup();
    render(<ReguaDaCobranca tolerancia={7} />);
    expect(screen.getByText(/Day 5:/)).toBeTruthy();
    // #2753: a tolerância é de pagamento atrasado; o trial não a espera.
    expect(screen.getByText(/A free trial that ends without payment doesn't wait for it/)).toBeTruthy();
    const campo = screen.getByLabelText("Grace days");
    await u.clear(campo);
    await u.type(campo, "10");
    expect(screen.getByText(/Day 8:/)).toBeTruthy();
    await u.click(screen.getByRole("button", { name: "Save dunning schedule" }));
    await waitFor(() => expect(h.patch).toHaveBeenCalledWith("/api/v1/admin/cobranca/regua", { tolerancia_dias: 10 }));
  });
});

describe("Overview", () => {
  it("⭐ cada passo do checklist diz se está feito, e o próximo leva a quem faz", () => {
    const { container } = render(<VisaoGeral dados={VAZIA} checklist={montarChecklist(VAZIA)} idioma="en" agora={new Date("2026-10-10T12:00:00Z")} />);
    expect(container.querySelector('[data-passo="chave"]')?.getAttribute("data-feito")).toBe("false");
    expect(screen.getByRole("link", { name: "Do it now" }).getAttribute("href")).toBe("/admin/cobranca?aba=conexao");
    expect(screen.queryByText(/duas assinaturas ativas/)).toBeNull();
  });

  it("problemas do dono aparecem só quando existem", () => {
    const comProblema = { ...VAZIA, problemas: { ...VAZIA.problemas, cobrancaDupla: 2 } };
    render(<VisaoGeral dados={comProblema} checklist={montarChecklist(comProblema)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/2 customers with two active subscriptions\./)).toBeTruthy();
  });

  it("⭐ avisos recusados por assinatura viram problema com o que fazer (segredo trocado não fica em silêncio)", () => {
    const recusados = { ...VAZIA, problemas: { ...VAZIA.problemas, avisosRecusados: 4 } };
    render(<VisaoGeral dados={recusados} checklist={montarChecklist(recusados)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/4 payment notifications rejected in the last 24 h:/)).toBeTruthy();
  });

  it("um problema só fala no singular, sem '(s)'", () => {
    const um = { ...VAZIA, problemas: { ...VAZIA.problemas, cobrancaDupla: 1 } };
    render(<VisaoGeral dados={um} checklist={montarChecklist(um)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/^1 customer with two active subscriptions\./)).toBeTruthy();
  });

  it("⭐ em modo de teste, a faixa diz que as empresas reais ainda não pagam; em produção, some", () => {
    const { rerender } = render(<FaixaDoModoDeTeste modo="teste" idioma="en" />);
    expect(screen.getByRole("alert").textContent).toContain("your real companies can't pay yet.");
    rerender(<FaixaDoModoDeTeste modo="producao" idioma="en" />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Clients", () => {
  it("⭐ copiar o link de pagamento põe o link na área de transferência (o revendedor manda pelo WhatsApp)", async () => {
    const u = userEvent.setup();
    render(<CopiarLinkDePagamento link="https://invoice.stripe.com/i/x" />);
    await u.click(screen.getByRole("button", { name: "Copy payment link" }));
    expect(await navigator.clipboard.readText()).toBe("https://invoice.stripe.com/i/x");
  });
});

describe("Conexão com o Asaas (PR 3b)", () => {
  it("⭐ a escolha Stripe × Asaas tem uma frase cada, sem prometer débito automático no Pix; escolher o Asaas troca o rótulo, a dica, o exemplo da chave e a URL do aviso", async () => {
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={VAZIA.urlDoWebhook} />);
    expect(screen.getByText(/charges the card automatically every month and accepts bank slips, but doesn't have Pix\./)).toBeTruthy();
    expect(screen.getByText(/every month the customer receives the charge and pays by Pix, bank slip or card:/)).toBeTruthy();
    expect(screen.getByText(/Recommended if your customers are in Brazil\./)).toBeTruthy();
    expect(screen.queryByText(/recorrentes/)).toBeNull();
    await userEvent.setup().selectOptions(screen.getByLabelText("Provider"), "asaas");
    expect((screen.getByLabelText("Asaas API key") as HTMLInputElement).placeholder).toBe("$aact_hmlg_…");
    expect(screen.getByText(/In Asaas: menu Integrations/)).toBeTruthy();
    expect(screen.getByText("https://crm.exemplo.com/api/v1/webhooks/cobranca/asaas")).toBeTruthy();
  });

  it("⭐ Asaas sem API de avisos: URL, token e eventos copiáveis UMA vez, e 'Pronto' fecha o passo", async () => {
    const TOKEN = ["token", "do", "aviso", "0123456789abcdef"].join("_");
    h.post.mockResolvedValue({
      data: { modo: "teste", webhook: { manual: { url: "https://crm.exemplo.com/api/v1/webhooks/cobranca/asaas", segredo: TOKEN, eventos: ["PAYMENT_CONFIRMED", "PAYMENT_OVERDUE"] } }, publicadas: 0 },
    });
    const u = userEvent.setup();
    render(<ConexaoDaCobranca provedor={null} modo={null} last4={null} urlDoWebhook={VAZIA.urlDoWebhook} />);
    await u.selectOptions(screen.getByLabelText("Provider"), "asaas");
    await u.type(screen.getByLabelText("Asaas API key"), CHAVE_ASAAS);
    await u.click(screen.getByRole("button", { name: "Test and connect" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/admin/cobranca/conexao", { provedor: "asaas", chave: CHAVE_ASAAS }));
    const nome = "One step left: register the payment notification in Asaas";
    const passo = await screen.findByRole("region", { name: nome });
    expect(passo.textContent).toContain(TOKEN);
    // Os eventos se marcam um a um no painel do Asaas: um por linha, não uma lista para colar.
    expect([...passo.querySelectorAll("li[data-evento]")].map((li) => li.textContent)).toEqual(["PAYMENT_CONFIRMED", "PAYMENT_OVERDUE"]);
    // Cada campo do formulário do Asaas com o valor certo, e o aviso que já existir é EDITADO, não duplicado.
    for (const campo of ["API version: v3", "Sync queue enabled: Yes", "Delivery type: Sequential", "If there's already a notification with the address below, edit it and change only the token; if not, click Add and fill it in like this:"]) {
      expect(passo.textContent).toContain(campo);
    }
    const { toast } = await import("sonner");
    expect(toast.warning).toHaveBeenCalledWith("Connected. One step left: register the notification in Asaas (see below).");
    expect(toast.success).not.toHaveBeenCalled();
    await u.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await navigator.clipboard.readText()).toBe(TOKEN);
    await u.click(screen.getByRole("button", { name: "Done, I've registered it" }));
    expect(screen.queryByRole("region", { name: nome })).toBeNull();
  });
});

describe("Visão geral com o Asaas (PR 3b)", () => {
  const ASAAS = { ...VAZIA, provedor: "asaas" as const };

  it("⭐ avisos recusados do Asaas dizem que o token do aviso não é o do sistema e como trocá-lo, sem a palavra 'assinatura'", () => {
    const d = { ...ASAAS, problemas: { ...VAZIA.problemas, avisosRecusados: 3 } };
    render(<VisaoGeral dados={d} checklist={montarChecklist(d)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/^3 Asaas notifications rejected in the last 24 h:/).textContent).toContain("Connect again on the Connection tab; if the notification was registered by hand, replace its token with the new one.");
    expect(screen.queryByText(/a assinatura não confere/)).toBeNull();
  });

  it("avisos sem empresa, no Asaas, lembram que a conta pode ter outras vendas (o aviso assina todos os pagamentos dela)", () => {
    const d = { ...ASAAS, problemas: { ...VAZIA.problemas, avisosComErro: 1 } };
    render(<VisaoGeral dados={d} checklist={montarChecklist(d)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/^1 provider notification with no matching company in the last 90 days\./).textContent).toContain("If you use this Asaas account for other sales, these notifications are from those and can be ignored.");
  });

  it("controle: na Stripe, as frases de sempre", () => {
    const d = { ...VAZIA, provedor: "stripe" as const, problemas: { ...VAZIA.problemas, avisosRecusados: 1, avisosComErro: 1 } };
    render(<VisaoGeral dados={d} checklist={montarChecklist(d)} idioma="en" agora={new Date()} />);
    expect(screen.getByText(/the signature doesn't match\./)).toBeTruthy();
    expect(screen.queryByText(/outras vendas/)).toBeNull();
  });
});
