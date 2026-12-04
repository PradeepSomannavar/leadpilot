import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), del: vi.fn(), refresh: vi.fn(), invalidate: vi.fn(), showApiError: vi.fn(), copiar: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: h.invalidate }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post, patch: h.patch, delete: h.del } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: h.showApiError }));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: h.copiar }));

import { CardDeCobranca, fimDoDia } from "@/components/admin/tenants/CardDeCobranca";
import { ApiError } from "@/lib/api/types";

const ORG = "bbbbbbbb-0000-4000-8000-000000000001";
const BASE = `/api/v1/admin/tenants/${ORG}/assinatura`;
const BASIC = { id: "cccccccc-0000-4000-8000-000000000001", nome: "Básico", arquivado_em: null };
const PRO = { id: "cccccccc-0000-4000-8000-000000000002", nome: "Pro", arquivado_em: null };
const OLD = { id: "cccccccc-0000-4000-8000-000000000003", nome: "Velho", arquivado_em: "2026-09-01T00:00:00Z" };
const IN_TEST = { plano_id: BASIC.id, estado: "trial" as const, trial_ate: "2026-10-10T12:00:00Z", prazo_extra_ate: null, provedor: null, plano_agendado_id: null, proximo_vencimento: null };

beforeEach(() => {
  vi.clearAllMocks();
  for (const f of [h.post, h.patch, h.del]) f.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe("card Tenant billing", () => {
  it("exempt: it says this, it only offers active plans, and assigning calls POST", async () => {
    const u = userEvent.setup();
    render(<CardDeCobranca orgId={ORG} planos={[BASIC, PRO, OLD]} assinatura={null} suspensaPorCobranca={false} rotuloAntigo={null} />);
    expect(screen.getByText("Exempt: doesn't pay and has no limits.")).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Velho" })).toBeNull();
    await u.selectOptions(screen.getByLabelText("Company plan"), PRO.id);
    await u.click(screen.getByRole("button", { name: "Assign plan" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(BASE, { plano_id: PRO.id }));
    expect(h.refresh).toHaveBeenCalled();
    expect(h.invalidate).toHaveBeenCalledWith({ queryKey: ["admin", "tenant", ORG] });
    expect(screen.queryByRole("button", { name: "Give extension" })).toBeNull();
  });

  it("with signature: changing is PATCH, giving a deadline sends the end of the day, making it exempt is DELETE", async () => {
    const u = userEvent.setup();
    render(<CardDeCobranca orgId={ORG} planos={[BASIC, PRO]} assinatura={IN_TEST} suspensaPorCobranca={false} rotuloAntigo={null} />);
    expect(screen.getByText("Free trial")).toBeTruthy();
    await u.selectOptions(screen.getByLabelText("Company plan"), PRO.id);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(h.patch).toHaveBeenCalledWith(BASE, { plano_id: PRO.id }));
    await waitFor(() => expect(h.invalidate).toHaveBeenCalledTimes(1));
    await u.type(screen.getByLabelText("Extend until"), "2026-10-20");
    await u.click(screen.getByRole("button", { name: "Give extension" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(`${BASE}/prazo`, { ate: fimDoDia("2026-10-20") }));
    await waitFor(() => expect(h.invalidate).toHaveBeenCalledTimes(2));
    await u.click(screen.getByRole("button", { name: "Make exempt" }));
    await waitFor(() => expect(h.del).toHaveBeenCalledWith(BASE));

    await waitFor(() => expect(h.invalidate).toHaveBeenCalledTimes(3));
    expect(h.invalidate).toHaveBeenLastCalledWith({ queryKey: ["admin", "tenant", ORG] });
  });

  it("suspended due to no line charge: warns and even offers to make it exempt (heals the failed attempt)", async () => {
    const u = userEvent.setup();
    render(<CardDeCobranca orgId={ORG} planos={[BASIC]} assinatura={null} suspensaPorCobranca rotuloAntigo="pro" />);
    expect(screen.getByRole("status").textContent).toContain("Suspended for non-payment");
    expect(screen.getByRole("button", { name: "Make exempt" })).toBeTruthy();
    expect(screen.getByText(/Old label:/).textContent).toContain("pro");
    await u.click(screen.getByRole("button", { name: "Make exempt" }));
    await waitFor(() => expect(h.invalidate).toHaveBeenCalledWith({ queryKey: ["admin", "tenant", ORG] }));
  });

  it("⭐ switch to a plan where usage does not fit: the LIST of what to remove (D-4), without generic toast or refresh", async () => {
    const u = userEvent.setup();
    h.patch.mockRejectedValueOnce(
      new ApiError(409, "plan_limit_reached", { excedente: { assentos: 2, canais: 1 } }, "req-1", "O uso atual não cabe no plano escolhido."),
    );
    render(<CardDeCobranca orgId={ORG} planos={[BASIC, PRO]} assinatura={IN_TEST} suspensaPorCobranca={false} rotuloAntigo={null} />);
    await u.selectOptions(screen.getByLabelText("Company plan"), PRO.id);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Revoke access for 2 person(s) in Team.");
    expect(alert.textContent).toContain("Delete 1 number(s) in Connections.");
    expect(h.showApiError).not.toHaveBeenCalled();
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("another route error follows the usual toast, and no list appears", async () => {
    const u = userEvent.setup();
    const error = new ApiError(409, "pagamento_pendente", undefined, "req-2", "O teste grátis acabou.");
    h.patch.mockRejectedValueOnce(error);
    render(<CardDeCobranca orgId={ORG} planos={[BASIC, PRO]} assinatura={IN_TEST} suspensaPorCobranca={false} rotuloAntigo={null} />);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(h.showApiError).toHaveBeenCalledWith(error));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("endOfDay returns ISO UTC of the end of that local day", () => {
    expect(new Date(fimDoDia("2026-10-20")).getTime()).toBe(new Date(2026, 9, 20, 23, 59, 59).getTime());
  });
});

describe("payment link", () => {
  const LINK = "https://checkout.stripe.com/c/pay/cs_test_link";
  const CNPJ = "11222333000181";
  const generate = () => screen.getByRole("button", { name: "Generate payment link" });
  const card = (extra: Partial<Parameters<typeof CardDeCobranca>[0]> = {}) =>
    render(<CardDeCobranca orgId={ORG} planos={[BASIC]} assinatura={IN_TEST} suspensaPorCobranca={false} rotuloAntigo={null} {...extra} />);

  it("field only with requestDocument, pre-filled; wrong digit disables and does not post", async () => {
    const u = userEvent.setup();
    card();
    expect(screen.queryByLabelText("Payer's tax ID (CPF or CNPJ)")).toBeNull();
    cleanup();
    card({ pedeDocumento: true, documentoDoCadastro: CNPJ });
    const field = screen.getByLabelText("Payer's tax ID (CPF or CNPJ)") as HTMLInputElement;
    expect(field.value).toBe(CNPJ);
    expect((generate() as HTMLButtonElement).disabled).toBe(false);
    await u.clear(field);
    await u.type(field, "11.222.333/0001-80");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Check the tax ID (CPF or CNPJ): the digits don't match.")).toBeTruthy();
    expect((generate() as HTMLButtonElement).disabled).toBe(true);
    await u.click(generate());
    expect(h.post).not.toHaveBeenCalled();
  });

  it("POST to ${BASE}/checkout with the document without a mask; the link appears readOnly and Copy calls copyToClipboard", async () => {
    const u = userEvent.setup();
    h.post.mockResolvedValueOnce({ data: { url: LINK } });
    h.copiar.mockResolvedValue(true);
    card({ pedeDocumento: true });
    expect((generate() as HTMLButtonElement).disabled).toBe(true);
    await u.type(screen.getByLabelText("Payer's tax ID (CPF or CNPJ)"), "11.222.333/0001-81");
    await u.click(generate());
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(`${BASE}/checkout`, { documento: CNPJ }));
    const field = (await screen.findByLabelText("Payment link")) as HTMLInputElement;
    expect(field.value).toBe(LINK);
    expect(field.readOnly).toBe(true);
    expect(h.refresh).toHaveBeenCalled();
    await waitFor(() => expect(h.invalidate).toHaveBeenCalledWith({ queryKey: ["admin", "tenant", ORG] }));
    await u.click(screen.getByRole("button", { name: "Copy payment link" }));
    expect(h.copiar).toHaveBeenCalledWith(LINK);
  });

  it("⭐ changing the plan removes the link from the screen (changing it expires at the provider); exchange refused keeps it", async () => {
    const u = userEvent.setup();
    h.post.mockResolvedValueOnce({ data: { url: LINK } });
    card({ planos: [BASIC, PRO] });
    await u.click(generate());
    await screen.findByLabelText("Payment link");
    const error = new ApiError(409, "conflict", undefined, "req-4", "Rejected.");
    h.patch.mockRejectedValueOnce(error);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(h.showApiError).toHaveBeenCalledWith(error));
    expect(screen.getByLabelText("Payment link")).toBeTruthy();
    await u.selectOptions(screen.getByLabelText("Company plan"), PRO.id);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(h.patch).toHaveBeenLastCalledWith(BASE, { plano_id: PRO.id }));
    await waitFor(() => expect(screen.queryByLabelText("Payment link")).toBeNull());
    expect(screen.queryByRole("button", { name: "Copy payment link" })).toBeNull();
  });

  it("without requestDocument posts {}", async () => {
    const u = userEvent.setup();
    h.post.mockResolvedValueOnce({ data: { url: LINK } });
    card();
    await u.click(generate());
    await waitFor(() => expect(h.post).toHaveBeenCalledWith(`${BASE}/checkout`, {}));
  });

  it("without block in active and exempt", () => {
    card({ assinatura: { ...IN_TEST, estado: "ativa" } });
    expect(screen.queryByRole("button", { name: "Generate payment link" })).toBeNull();
    cleanup();
    card({ assinatura: null, pedeDocumento: true });
    expect(screen.queryByRole("button", { name: "Generate payment link" })).toBeNull();
    expect(screen.queryByLabelText("Payer's tax ID (CPF or CNPJ)")).toBeNull();
  });

  it("error goes to showApiError and does not show link", async () => {
    const u = userEvent.setup();
    const error = new ApiError(409, "empresa_sem_email", undefined, "req-3", "The company doesn't have an administrator with an email yet. Generate the link after an administrator invitation is accepted.");
    h.post.mockRejectedValueOnce(error);
    card();
    await u.click(generate());
    await waitFor(() => expect(h.showApiError).toHaveBeenCalledWith(error));
    expect(screen.queryByLabelText("Payment link")).toBeNull();
    expect(h.refresh).not.toHaveBeenCalled();
    expect((generate() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("#2961: B exception (reseller without any plan: the company is exempt)", () => {
  it("⭐ free and without any plan: no generate link button, no document field, just the way to create a plan", () => {
    render(<CardDeCobranca orgId={ORG} planos={[]} assinatura={null} suspensaPorCobranca={false} rotuloAntigo={null} pedeDocumento />);
    expect(screen.getByText("Exempt: doesn't pay and has no limits.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Generate payment link" })).toBeNull();
    expect(screen.queryByLabelText("Payer's tax ID (CPF or CNPJ)")).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign plan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Make exempt" })).toBeNull();
    expect(screen.getByRole("link", { name: "Create a plan in Billing" }).getAttribute("href")).toBe("/admin/cobranca");
  });
});
