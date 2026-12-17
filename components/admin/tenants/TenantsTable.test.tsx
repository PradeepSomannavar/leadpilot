import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { AdminTenantRow } from "@/hooks/useAdminTenants";

const { suspender } = vi.hoisted(() => ({ suspender: vi.fn() }));

vi.mock("@/hooks/useSuspendTenant", () => ({
  useSuspendTenant: () => ({ mutate: suspender, isPending: false }),
}));

import { TenantsTable } from "./TenantsTable";

function linha(parcial: Partial<AdminTenantRow>): AdminTenantRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "acme",
    display_name: "Acme",
    legal_name: null,
    cnpj: null,
    status: "active",
    onboarded_at: "2026-01-15T12:00:00.000Z",
    suspended_at: null,
    suspended_kind: null,
    created_at: "2026-01-01T12:00:00.000Z",
    user_count: [{ count: 3 }],
    conversations_count: [{ count: 12 }],
    ...parcial,
  };
}

function montar(...data: AdminTenantRow[]) {
  return render(
    <TenantsTable
      data={data}
      hasNextPage={false}
      isFetchingNextPage={false}
      onLoadMore={() => {}}
    />,
  );
}

describe("row shortcuts — the three buttons", () => {
  it("appear on every row, each with an English aria-label and title", () => {
    montar(
      linha({}),
      linha({ id: "22222222-2222-4222-8222-222222222222", display_name: "Beta" }),
    );

    // Duas linhas × três botões — o "toda linha" da prova 1.
    expect(screen.getAllByLabelText(/^Check the health of (Acme|Beta)$/)).toHaveLength(2);
    expect(screen.getAllByLabelText(/^Edit the data of (Acme|Beta)$/)).toHaveLength(2);
    expect(screen.getAllByLabelText(/^Suspend (Acme|Beta)$/)).toHaveLength(2);

    const acompanhamento = screen.getByLabelText("Check the health of Acme");
    expect(acompanhamento).toHaveAttribute("title", "Check the health of Acme");

    const edicao = screen.getByLabelText("Edit the data of Acme");
    expect(edicao).toHaveAttribute("title", "Edit the data of Acme");

    const suspensao = screen.getByLabelText("Suspend Acme");
    expect(suspensao).toHaveAttribute("title", "Suspend Acme");
    // Ícone só: o rótulo acessível é a ÚNICA coisa que o leitor de tela anuncia.
    expect(suspensao.tagName).toBe("BUTTON");
  });

  it("Acompanhar and Editar NAVIGATE: links to the correct tenant page", () => {
    montar(linha({}));

    const acompanhamento = screen.getByLabelText("Check the health of Acme");
    expect(acompanhamento).toHaveAttribute("href", "/admin/tenants/11111111-1111-4111-8111-111111111111/health");

    const edicao = screen.getByLabelText("Edit the data of Acme");
    expect(edicao).toHaveAttribute("href", "/admin/tenants/11111111-1111-4111-8111-111111111111");
  });
});

describe("the lifecycle button responds to the row's status", () => {
  it("a suspended tenant shows Reativar, not Suspender", () => {
    montar(
      linha({
        id: "33333333-3333-4333-8333-333333333333",
        display_name: "Gama",
        status: "suspended",
        suspended_at: "2026-02-01T12:00:00.000Z",
      }),
    );

    expect(screen.getByLabelText(/Reactivate/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Suspend /)).toBeNull();
  });

  it("suspension for nonpayment does NOT offer Reativar: the shortcut leads to the record", () => {
    // A rota /reactivate recusa esta com 409 `suspensao_de_cobranca`; a saída é
    // o card Cobrança da ficha (Dar prazo / Tornar isenta).
    montar(
      linha({
        id: "77777777-7777-4777-8777-777777777777",
        display_name: "Zeta",
        status: "suspended",
        suspended_at: "2026-02-01T12:00:00.000Z",
        suspended_kind: "cobranca",
      }),
    );

    expect(screen.queryByLabelText(/Reactivate/)).toBeNull();
    expect(screen.queryByLabelText(/^Suspend /)).toBeNull();
    expect(screen.getByLabelText("Suspended for non-payment — Zeta")).toHaveAttribute(
      "href",
      "/admin/tenants/77777777-7777-4777-8777-777777777777",
    );
  });

  it("an active tenant keeps Suspender (and the list retains the other two)", () => {
    montar(linha({}));

    expect(screen.getByLabelText("Suspend Acme")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Reactivate/)).toBeNull();
    expect(screen.getByLabelText("Check the health of Acme")).toBeInTheDocument();
    expect(screen.getByLabelText("Edit the data of Acme")).toBeInTheDocument();
  });
});

describe("redacted tenant", () => {
  it("offers none of the three shortcuts", () => {
    montar(
      linha({
        id: "44444444-4444-4444-8444-444444444444",
        display_name: "Apagada",
        status: "redacted",
        onboarded_at: null,
      }),
    );

    expect(screen.queryByLabelText(/^Check the health of /)).toBeNull();
    expect(screen.queryByLabelText(/^Edit the data of /)).toBeNull();
    expect(screen.queryByLabelText(/^Suspend /)).toBeNull();
    expect(screen.queryByLabelText(/Reactivate/)).toBeNull();
  });

  it("remains reachable: the row retains the record link", () => {
    montar(
      linha({
        id: "44444444-4444-4444-8444-444444444444",
        display_name: "Apagada",
        status: "redacted",
        onboarded_at: null,
      }),
    );

    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "/admin/tenants/44444444-4444-4444-8444-444444444444",
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});

describe("suspend without leaving the list", () => {
  it("opens the dialog with display_name, and canceling does not trigger the mutation", async () => {
    const user = userEvent.setup();
    const urlAntes = window.location.href;
    montar(linha({ id: "55555555-5555-4555-8555-555555555555", display_name: "Delta" }));

    await user.click(screen.getByLabelText("Suspend Delta"));

    const dialogo = await screen.findByRole("alertdialog");
    // O nome do tenant TEM de estar no diálogo: suspender sem saber quem é o alvo
    // é como se derruba a instalação errada.
    expect(within(dialogo).getByText("Delta")).toBeInTheDocument();

    await user.click(within(dialogo).getByRole("button", { name: "Cancel" }));

    expect(suspender).not.toHaveBeenCalled();
    // Não navega: a posição na lista é preservada.
    expect(window.location.href).toBe(urlAntes);
    expect(screen.getByText("Delta")).toBeInTheDocument();
  });

  it("confirming with a valid reason triggers the correct mutation — action, not navigation", async () => {
    const user = userEvent.setup();
    montar(linha({ id: "66666666-6666-4666-8666-666666666666", display_name: "Épsilon" }));

    await user.click(screen.getByLabelText("Suspend Épsilon"));
    const dialogo = await screen.findByRole("alertdialog");

    await user.type(
      within(dialogo).getByRole("textbox"),
      "CNPJ duplicado na base, revisão manual.",
    );
    await user.click(within(dialogo).getByRole("button", { name: /Confirm suspension/ }));

    expect(suspender).toHaveBeenCalledTimes(1);
    expect(suspender).toHaveBeenCalledWith(
      { id: "66666666-6666-4666-8666-666666666666", reason: "CNPJ duplicado na base, revisão manual." },
      expect.anything(),
    );
  });
});
