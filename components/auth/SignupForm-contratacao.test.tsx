import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ signup: vi.fn(), replace: vi.fn() }));
vi.mock("@/app/actions/auth/signUp", () => ({ signUp: h.signup }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: h.replace }) }));
import { SignupForm } from "./SignupForm";
const P = "11111111-1111-4111-8111-111111111111", T = "22222222-2222-4222-8222-222222222222";
const plans = [{ id: P, nome: "Pago", preco_cents: 120000, moeda: "BRL", intervalo: "ano" as const, trial_dias: 0 }, { id: T, nome: "Test", preco_cents: 10000, moeda: "BRL", intervalo: "mes" as const, trial_dias: 7 }];
function fill() {
  fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "Empresa fictícia" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "pessoa@example.test" } });
  fireEvent.change(screen.getByLabelText("Password", { exact: true }), { target: { value: "SenhaTeste2026!" } });
  fireEvent.change(screen.getByLabelText("Confirm password", { exact: true }), { target: { value: "SenhaTeste2026!" } });
}
beforeEach(() => { vi.clearAllMocks(); h.signup.mockResolvedValue({ ok: true, sessao_ativa: false }); });
describe("Explicit commitment in the native form", () => {
  it("A paid plan changes the CTA and sends intent while preserving email confirmation", async () => {
    render(<SignupForm planos={plans} planoInicial={P} />); fill();
    fireEvent.click(screen.getByRole("button", { name: "Create account and continue to payment" }));
    await waitFor(() => expect(h.signup).toHaveBeenCalledTimes(1));
    expect(h.signup.mock.calls[0]?.[0]).toMatchObject({ cobranca_plan_id: P, continuar_pagamento: true });
    expect(await screen.findByText("Confirm your email")).toBeVisible();
    expect(screen.getByText(/Your plan is saved\./)).toBeVisible();
  });
  it("Switching to trial before submission removes the automatic payment commitment", async () => {
    render(<SignupForm planos={plans} planoInicial={P} />); fill();
    fireEvent.change(screen.getByLabelText("Plan"), { target: { value: T } });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(h.signup).toHaveBeenCalledTimes(1));
    expect(h.signup.mock.calls[0]?.[0]).toMatchObject({ cobranca_plan_id: T, continuar_pagamento: false });
  });
});
