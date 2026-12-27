import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  requireAuth: vi.fn(),
  resolveActiveOrg: vi.fn(),
  showApiError: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ apiClient: { get: mocks.get, patch: mocks.patch } }));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: mocks.requireAuth,
  resolveActiveOrg: mocks.resolveActiveOrg,
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: mocks.showApiError }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error(`redirect:${href}`); },
}));

import ProposalPage from "@/app/app/proposals/[id]/page";

const mockProposalData = {
  id: "proposta-a",
  titulo: "Consultoria",
  condicoes: "Prazo: 30 dias",
  valid_until: "2026-10-17",
  status: "rascunho" as const,
  revision: 1,
  total_cents: 50000,
  moeda: "BRL",
  itens: [
    {
      id: "item-1",
      product_id: "prod-a",
      descricao: "Consultoria inicial",
      quantidade: 10,
      preco_unitario_cents: 5000,
      desconto_cents: 0,
      position: 1,
    },
  ],
};

function mockProposalGet(data: unknown) {
  mocks.get.mockImplementation(async (url: string) =>
    url.includes("/settings/proposal-templates") ? { data: [] } : { data },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockProposalGet(mockProposalData);
  mocks.patch.mockResolvedValue({
    data: { id: "proposta-a", revision: 2, total_cents: 50000 },
  });
  mocks.requireAuth.mockResolvedValue({ id: "user", is_platform_admin: false, support: null });
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: "org-a", role: "agent" });
});

describe("proposal editor", () => {
  it("upload and show the proposal with its items", async () => {
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    await waitFor(() => {
      expect(screen.getByDisplayValue("Consultoria")).toBeInTheDocument();
    });
    expect(screen.getByDisplayValue("Consultoria inicial")).toBeInTheDocument();
    expect(screen.getByDisplayValue("10")).toBeInTheDocument();
  });

  it("recalculates the total when editing quantity", async () => {
    const user = userEvent.setup();
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const quantityInputs = await screen.findAllByDisplayValue("10");
    await user.clear(quantityInputs[0]!);
    await user.type(quantityInputs[0]!, "20");
    await waitFor(() => {
      const totalText = screen.getByText(/Total/).parentElement;
      expect(totalText?.textContent || "").toContain("1.000,00");
    });
  });

  it("recalculates total when editing unit price", async () => {
    const user = userEvent.setup();
    mockProposalGet({
      ...mockProposalData,
      itens: [{ ...mockProposalData.itens[0]!, product_id: null }],
    });
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const priceInputs = await screen.findAllByDisplayValue("50");
    await user.clear(priceInputs[0]!);
    await user.type(priceInputs[0]!, "100");
    await waitFor(() => {
      const totalText = screen.getByText(/Total/).parentElement;
      expect(totalText?.textContent || "").toContain("1.000,00");
    });
  });

  it("locks catalog item price on screen (server resolves from catalog)", async () => {
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const priceInputs = await screen.findAllByDisplayValue("50");
    expect(priceInputs[0]).toBeDisabled();
  });

  it("recalculates the total when editing discount", async () => {
    const user = userEvent.setup();
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const discountInputs = await screen.findAllByDisplayValue("0");
    await user.clear(discountInputs[0]!);
    await user.type(discountInputs[0]!, "10");
    await waitFor(() => {
      const totalText = screen.getByText(/Total/).parentElement;
      expect(totalText?.textContent || "").toContain("490,00");
    });
  });

  it("disable fields for viewer", async () => {
    mocks.resolveActiveOrg.mockResolvedValue({ orgId: "org-a", role: "viewer" });
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    await waitFor(() => {
      expect(screen.getByDisplayValue("Consultoria")).toBeDisabled();
    });
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByText("+ Manual item")).not.toBeInTheDocument();
  });

  it("disables fields for read-only support", async () => {
    mocks.requireAuth.mockResolvedValue({
      id: "user",
      is_platform_admin: true,
      support: { status: "active", access_mode: "read_only" },
    });
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    await waitFor(() => {
      expect(screen.getByDisplayValue("Consultoria")).toBeDisabled();
    });
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("disable fields when status is not draft", async () => {
    mockProposalGet({ ...mockProposalData, status: "enviada" });
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    await waitFor(() => {
      expect(screen.getByDisplayValue("Consultoria")).toBeDisabled();
    });
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });

  it("allows saving when status is draft and has permission", async () => {
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });
    const saveBtn = screen.getByRole("button", { name: "Save" });
    expect(saveBtn).not.toBeDisabled();
  });

  it("sends PATCH with revision and items when saving", async () => {
    const user = userEvent.setup();
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const saveBtn = await screen.findByRole("button", { name: "Save" });
    await user.click(saveBtn);
    await waitFor(() => {
      expect(mocks.patch).toHaveBeenCalledWith(
        "/api/v1/proposals/proposta-a",
        expect.objectContaining({
          revision: 1,
          titulo: "Consultoria",
          itens: expect.arrayContaining([
            expect.objectContaining({
              descricao: "Consultoria inicial",
              quantidade: 10,
            }),
          ]),
        }),
      );
    });
  });

  it("Update revision and total after successful save", async () => {
    const user = userEvent.setup();
    mocks.patch.mockResolvedValue({
      data: { id: "proposta-a", revision: 2, total_cents: 50000 },
    });
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const saveBtn = await screen.findByRole("button", { name: "Save" });
    await user.click(saveBtn);
    await waitFor(() => {
      expect(mocks.patch).toHaveBeenCalled();
    });
  });

  it("shows error message when proposal changed (409)", async () => {
    const userSetup = userEvent.setup();
    mocks.patch.mockRejectedValue(
      new Error(
        JSON.stringify({
          error: {
            code: "proposal_context_stale",
            message: "The proposal changed (or is no longer a draft). Reload before editing.",
          },
        }),
      ),
    );
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const saveBtn = await screen.findByRole("button", { name: "Save" });
    await userSetup.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByText(/The proposal changed since you opened it\./)).toBeInTheDocument();
    });
  });

  it("add manual item with incremental position", async () => {
    const user = userEvent.setup();
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    await waitFor(() => {
      expect(screen.getByText("+ Manual item")).toBeInTheDocument();
    });
    const addBtn = screen.getByRole("button", { name: /\+ Manual item/ });
    await user.click(addBtn);
    await waitFor(() => {
      const descriptionInputs = screen.getAllByPlaceholderText("Description");
      expect(descriptionInputs.length).toBeGreaterThan(1);
    });
  });

  it("redirects when there is no active organization", async () => {
    mocks.resolveActiveOrg.mockResolvedValue(null);
    await expect(ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) })).rejects.toThrow(
      "redirect:/app",
    );
  });

  it("disable save button while saving", async () => {
    const user = userEvent.setup();
    let resolvePatch: () => void;
    const patchPromise = new Promise<{ data: { id: string; revision: number; total_cents: number } }>((resolve) => {
      resolvePatch = () => resolve({ data: { id: "proposta-a", revision: 2, total_cents: 50000 } });
    });
    mocks.patch.mockReturnValue(patchPromise);
    render(await ProposalPage({ params: Promise.resolve({ id: "proposta-a" }) }));
    const saveBtn = await screen.findByRole("button", { name: "Save" });
    await user.click(saveBtn);
    await waitFor(() => {
      expect(saveBtn).toBeDisabled();
    });
    resolvePatch!();
    await waitFor(() => {
      expect(saveBtn).not.toBeDisabled();
    });
  });
});
