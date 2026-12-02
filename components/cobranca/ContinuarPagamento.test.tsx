import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/types";

const h = vi.hoisted(() => ({ post: vi.fn(), abrir: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));
vi.mock("@/lib/cobranca/navegar", () => ({ abrirNoNavegador: h.abrir }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: h.replace, refresh: h.refresh }) }));
vi.mock("@/lib/i18n/IdiomaProvider", () => ({ useT: () => (s: string) => s }));
import { ContinuarPagamento } from "./ContinuarPagamento";

const props = {
  temIntencao: true, automatico: true, provedor: "stripe" as const,
  clienteExiste: false, documentoInicial: null, voltou: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  h.post.mockResolvedValue({ data: { url: "https://pagamento.example.test/fatura" } });
});
describe("Continuity through payment", () => {
  it("StrictMode cancels the rehearsal mount and makes a single POST", async () => {
    render(<StrictMode><ContinuarPagamento {...props} /></StrictMode>);
    await waitFor(() => expect(h.abrir).toHaveBeenCalledTimes(1));
    expect(h.post).toHaveBeenCalledTimes(1);
  });
  it("Confirmed intent proceeds without a third subscription action and only through native POST", async () => {
    render(<ContinuarPagamento {...props} />);
    await waitFor(() => expect(h.abrir).toHaveBeenCalledWith("https://pagamento.example.test/fatura"));
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/checkout", { volta: "contratacao", continuar_cadastro: true }, { timeoutMs: 90_000 });
    expect(screen.queryByRole("button", { name: "Subscribe" })).not.toBeInTheDocument();
    expect(window.location.search).toBe("?retomar=1");
  });
  it("Simple login or resumption without intent does not initiate billing", () => {
    render(<ContinuarPagamento {...props} automatico={false} temIntencao={false} />);
    expect(h.post).not.toHaveBeenCalled();
    expect(screen.getByText(/Review the plan and period above before continuing to payment\./)).toBeVisible();
  });
  it("Asaas requests only the missing document; filling it does not submit before clicking", async () => {
    render(<ContinuarPagamento {...props} provedor="asaas" />);
    const continueLocal = screen.getByRole("button", { name: "Continue to payment" });
    expect(continueLocal).toBeDisabled();
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Payer's tax ID (CPF or CNPJ)"), { target: { value: "11222333000181" } });
    expect(continueLocal).toBeEnabled();
    expect(h.post).not.toHaveBeenCalled();
    fireEvent.click(continueLocal);
    await waitFor(() => expect(h.abrir).toHaveBeenCalledTimes(1));
    expect(h.post.mock.calls[0]?.[1]).toEqual({ volta: "contratacao", continuar_cadastro: true, documento: "11222333000181" });
  });
  it("Without a previous receipt, the current click manually confirms payment without inventing intent", async () => {
    render(<ContinuarPagamento {...props} provedor="asaas" automatico={false} temIntencao={false} />);
    fireEvent.change(screen.getByLabelText("Payer's tax ID (CPF or CNPJ)"), { target: { value: "11222333000181" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(h.abrir).toHaveBeenCalledTimes(1));
    expect(h.post.mock.calls[0]?.[1]).toEqual({ volta: "contratacao", documento: "11222333000181" });
  });
  it("A changed plan or expired receipt rereads the summary without creating or repeating a charge", async () => {
    h.post.mockRejectedValueOnce(new ApiError(409, "state_conflict", undefined, "r", "Review your plan and continue to payment."));
    render(<ContinuarPagamento {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Review your plan and continue to payment.");
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.abrir).not.toHaveBeenCalled();
  });
  it("A double click while waiting keeps a single request", async () => {
    let complete!: (v: { data: { url: string } }) => void;
    h.post.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    render(<ContinuarPagamento {...props} automatico={false} />);
    const button = screen.getByRole("button", { name: "Continue to payment" });
    fireEvent.click(button); fireEvent.click(button);
    expect(h.post).toHaveBeenCalledTimes(1);
    complete({ data: { url: "https://pagamento.example.test/fatura" } });
    await waitFor(() => expect(h.abrir).toHaveBeenCalledTimes(1));
  });
  it("A lost response or existing checkout uses the gateway invoice", async () => {
    h.post.mockRejectedValueOnce(new ApiError(409, "pagamento_em_andamento", { link_de_pagamento: "https://pagamento.example.test/existente" }, "r", "In progress"));
    render(<ContinuarPagamento {...props} />);
    await waitFor(() => expect(h.abrir).toHaveBeenCalledWith("https://pagamento.example.test/existente"));
    expect(h.post).toHaveBeenCalledTimes(1);
  });
  it("Gateway failure keeps a recoverable exit without redirecting or automatically retrying", async () => {
    h.post.mockRejectedValueOnce(new ApiError(503, "provedor_indisponivel", undefined, "r", "Tente novamente em instantes."));
    render(<ContinuarPagamento {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Tente novamente em instantes.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    expect(h.abrir).not.toHaveBeenCalled();
    expect(h.post).toHaveBeenCalledTimes(1);
  });
  it("A success URL and an unconfirmed payment claim do not grant access", async () => {
    h.post.mockResolvedValue({ data: { estado: "trial", org_operante: false } });
    render(<ContinuarPagamento {...props} automatico={false} voltou />);
    await waitFor(() => expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/sincronizar", {}));
    expect(await screen.findByRole("status")).toHaveTextContent("We haven't detected the payment confirmation yet.");
    expect(h.replace).not.toHaveBeenCalled();
    expect(h.abrir).not.toHaveBeenCalled();
  });
  it("Only real confirmation and an operational organization lead to first steps", async () => {
    h.post.mockResolvedValue({ data: { estado: "ativa", org_operante: true } });
    render(<ContinuarPagamento {...props} automatico={false} voltou />);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/onboarding/welcome"));
  });
  it("Active payment with an administrative block remains blocked", async () => {
    h.post.mockResolvedValue({ data: { estado: "ativa", org_operante: false } });
    render(<ContinuarPagamento {...props} automatico={false} voltou />);
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
    expect(h.replace).not.toHaveBeenCalled();
  });
  it("Confirmed cancellation shows the state and only rereads the screen without a new checkout", async () => {
    h.post.mockResolvedValue({ data: { estado: "cancelada", org_operante: false } });
    render(<ContinuarPagamento {...props} automatico={false} voltou />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Canceled"));
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(h.abrir).not.toHaveBeenCalled();
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post).toHaveBeenCalledWith("/api/v1/cobranca/assinatura/sincronizar", {});
  });
  it("Resuming a canceled subscription reports its state before any action", () => {
    render(<ContinuarPagamento {...props} automatico={false} temIntencao={false} cancelada />);
    expect(screen.getByRole("status")).toHaveTextContent("Canceled");
    expect(h.post).not.toHaveBeenCalled();
  });
  it("A missing provider does not attempt creation and shows an honest limitation", () => {
    render(<ContinuarPagamento {...props} provedor={null} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Billing is not available yet.");
    expect(h.post).not.toHaveBeenCalled();
  });
  it("Rejects an unsafe return link", async () => {
    h.post.mockResolvedValueOnce({ data: { url: "javascript:alert(1)" } });
    render(<ContinuarPagamento {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't prepare your payment.");
    expect(h.abrir).not.toHaveBeenCalled();
  });
});
