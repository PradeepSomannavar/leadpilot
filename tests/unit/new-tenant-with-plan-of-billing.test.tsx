import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ criar: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/team/InterfaceEditor", () => ({ InterfaceEditor: () => null }));
vi.mock("@/hooks/useCreateTenant", () => ({ useCreateTenant: () => ({ mutateAsync: h.criar }) }));

import { NewTenantForm } from "@/app/admin/(protected)/tenants/new/_form";

const PLAN = { id: "cccccccc-0000-4000-8000-000000000001", nome: "Básico", preco_cents: 4990, moeda: "BRL", intervalo: "mes", trial_dias: 14 };

beforeEach(() => {
  vi.clearAllMocks();
  h.criar.mockResolvedValue({ data: { id: "o1", slug: "loja-teste", display_name: "Loja Teste", owner_invitation: null } });
});

async function fillAndSend(): Promise<Record<string, unknown>> {
  const u = userEvent.setup();
  await u.type(screen.getByLabelText(/Display name/), "Loja Teste");
  await u.type(screen.getByLabelText(/Responsible party’s email/), "dono@loja.test");
  await u.click(screen.getByRole("button", { name: "Create organization" }));
  await waitFor(() => expect(h.criar).toHaveBeenCalledTimes(1));
  return h.criar.mock.calls[0]![0] as Record<string, unknown>;
}

describe("/admin/tenants/new — both ways", () => {
  it("billing turned off: the usual form, with the plan label", async () => {
    render(<NewTenantForm cobranca={{ ligada: false, planos: [] }} />);
    expect(screen.getByRole("combobox", { name: "Plan" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Billing plan" })).toBeNull();
    const sent = await fillAndSend();
    expect(sent.plan).toBe("standard");
    expect(sent).not.toHaveProperty("plano_id");
  });

  it("linked charging: charging plan in place of the label; the default is exempt and the label will not", async () => {
    render(<NewTenantForm cobranca={{ ligada: true, planos: [PLAN] }} />);
    expect(screen.getByRole("combobox", { name: "Billing plan" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Plan" })).toBeNull();
    const sent = await fillAndSend();
    expect(sent).not.toHaveProperty("plan");
    expect(sent.plano_id).toBeUndefined();
  });
});
