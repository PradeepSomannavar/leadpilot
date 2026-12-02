import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), refresh: vi.fn(), erro: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: h.erro } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post, patch: h.patch } }));

import { PlanosDaInstalacao, type PlanoDaTela } from "@/app/admin/(protected)/cobranca/_planos";

const PLAN: PlanoDaTela = {
  id: "cccccccc-0000-4000-8000-000000000001", nome: "Básico", preco_cents: 4990, moeda: "BRL", intervalo: "mes", trial_dias: 14,
  max_assentos: 3, max_canais: null, teto_ia_usd_cents: null, padrao_no_cadastro: false, oferecido_ao_cliente: true, arquivado_em: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.post.mockResolvedValue({ data: PLAN });
  h.patch.mockResolvedValue({ data: PLAN });
});
afterEach(cleanup);

async function fill(u: ReturnType<typeof userEvent.setup>, price: string) {
  await u.type(screen.getByLabelText("Plan name"), "Pro");
  await u.type(screen.getByLabelText("Price (BRL)"), price);
  await u.clear(screen.getByLabelText("Free trial days"));
  await u.type(screen.getByLabelText("Free trial days"), "7");
  await u.type(screen.getByLabelText("Maximum people"), "5");
}

describe("Installation plans", () => {
  it("create sends empty cents and limits as null, and reloads the screen", async () => {
    const u = userEvent.setup();
    render(<PlanosDaInstalacao planos={[]} />);
    await fill(u, "99,90");
    await u.click(screen.getByRole("button", { name: "Save plan" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(h.post).toHaveBeenCalledWith("/api/v1/admin/cobranca/planos", {
      nome: "Pro", preco_cents: 9990, moeda: "BRL", intervalo: "mes", trial_dias: 7,
      max_assentos: 5, max_canais: null, teto_ia_usd_cents: null,
    });
    expect(h.refresh).toHaveBeenCalled();
  });

  it("⭐ create in dollars (migration 9332): the chosen currency goes in the body and names the price field", async () => {
    const u = userEvent.setup();
    render(<PlanosDaInstalacao planos={[]} />);
    await u.selectOptions(screen.getByLabelText("Currency"), "USD");
    await u.type(screen.getByLabelText("Plan name"), "Pro");
    await u.type(screen.getByLabelText("Price (USD)"), "500");
    await u.click(screen.getByRole("button", { name: "Save plan" }));
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(1));
    expect(h.post.mock.calls[0]![1]).toMatchObject({ preco_cents: 50000, moeda: "USD" });
  });

  it("price below R$5 does not reach the route", async () => {
    const u = userEvent.setup();
    render(<PlanosDaInstalacao planos={[]} />);
    await fill(u, "4,99");
    await u.click(screen.getByRole("button", { name: "Save plan" }));
    expect(h.post).not.toHaveBeenCalled();
    expect(h.erro).toHaveBeenCalled();
  });

  it("archive and use in registration are PATCH of the plan", async () => {
    const u = userEvent.setup();
    render(<PlanosDaInstalacao planos={[PLAN]} />);
    await u.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(h.patch).toHaveBeenCalledWith(`/api/v1/admin/cobranca/planos/${PLAN.id}`, { arquivado: true }));
    await u.click(screen.getByRole("button", { name: "Use at sign-up" }));
    await waitFor(() => expect(h.patch).toHaveBeenCalledWith(`/api/v1/admin/cobranca/planos/${PLAN.id}`, { padrao_no_cadastro: true }));
  });

  it("edit loads the plan into the form and saves by PATCH", async () => {
    const u = userEvent.setup();
    render(<PlanosDaInstalacao planos={[PLAN]} />);
    await u.click(screen.getByRole("button", { name: "Edit" }));
    expect((screen.getByLabelText("Plan name") as HTMLInputElement).value).toBe("Básico");
    expect((screen.getByLabelText("Price (BRL)") as HTMLInputElement).value).toBe("49,90");

    expect(screen.getByLabelText("Currency")).toBeDisabled();
    await u.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(h.patch).toHaveBeenCalledTimes(1));
    expect(h.patch.mock.calls[0]![0]).toBe(`/api/v1/admin/cobranca/planos/${PLAN.id}`);
    expect(h.patch.mock.calls[0]![1]).not.toHaveProperty("moeda");
    expect(h.patch.mock.calls[0]![1]).toMatchObject({ nome: "Básico", preco_cents: 4990, max_assentos: 3 });
  });
  it("⭐ hiding a plan from companies is PATCH, and the hidden plan shows that only the owner assigns it", async () => {
    const u = userEvent.setup();
    const { rerender } = render(<PlanosDaInstalacao planos={[PLAN]} />);
    await u.click(screen.getByRole("button", { name: "Hide from companies" }));
    await waitFor(() =>
      expect(h.patch).toHaveBeenCalledWith(`/api/v1/admin/cobranca/planos/${PLAN.id}`, { oferecido_ao_cliente: false }),
    );
    rerender(<PlanosDaInstalacao planos={[{ ...PLAN, oferecido_ao_cliente: false }]} />);
    expect(screen.getByText("Only you assign")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show to companies" })).toBeTruthy();
  });
});
