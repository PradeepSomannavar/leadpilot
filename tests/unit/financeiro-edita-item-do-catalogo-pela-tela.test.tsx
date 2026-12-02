import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { apiClient } from "@/lib/api/client";
import { CatalogoFinanceiro } from "@/app/app/settings/tenant/financeiro/_client";

const ACCOUNT_BOX = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_DATABASE = "22222222-2222-4222-8222-222222222222";
const SHAPE_PIX = "33333333-3333-4333-8333-333333333333";
const PLAN_SERVICES = "44444444-4444-4444-8444-444444444444";
const RULE_ANA = "55555555-5555-4555-8555-555555555555";
const RECURRENCE_RENTAL = "66666666-6666-4666-8666-666666666666";


const DATA: Record<string, unknown[]> = {
  contas: [
    {
      id: ACCOUNT_BOX,
      name: "Caixa principal",
      kind: "cash",
      opening_balance_cents: 0,
      currency: "BRL",
    },
    {
      id: ACCOUNT_DATABASE,
      name: "Banco do dia",
      kind: "bank",
      opening_balance_cents: 0,
      currency: "BRL",
    },
  ],
  formas_de_pagamento: [{ id: SHAPE_PIX, name: "Pix", account_id: ACCOUNT_BOX }],
  planos_de_conta: [{ id: PLAN_SERVICES, name: "Serviços", direction: "in" }],
  regras_de_comissao: [
    {
      id: RULE_ANA,
      name: "Ana",
      attendant_user_id: "u-ana",
      event_type_id: null,
      percent: 30,
    },
  ],
  recorrencias: [
    {
      id: RECURRENCE_RENTAL,
      name: "Rent",
      account_id: ACCOUNT_BOX,
      direction: "out",
      amount_cents: 250000,
      currency: "BRL",
      day_of_month: 5,
    },
  ],

  assignable: [{ user_id: "u-ana", full_name: "Ana Souza", role: "agent" }],
  tipos: [{ id: "s-1", name: "Manicure" }],
};

async function build(canEdit = true) {
  const customer = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  render(
    <QueryClientProvider client={customer}>
      <CatalogoFinanceiro podeEditar={canEdit} comissaoDisponivel />
    </QueryClientProvider>,
  );
}


async function section(titulo: string): Promise<HTMLElement> {
  const header = await screen.findByRole("heading", { name: titulo, level: 2 });
  const block = header.closest("section");
  if (!block) throw new Error(`a seção "${titulo}" não está dentro de <section>`);
  return block as HTMLElement;
}

async function row(block: HTMLElement, text: RegExp | string): Promise<HTMLElement> {
  const target = await within(block).findByText(text, { exact: false });
  const item = target.closest("li");
  if (!item) throw new Error(`"${text}" não está dentro de <li>`);
  return item as HTMLElement;
}


async function editItem(block: HTMLElement, text: RegExp | string): Promise<void> {
  fireEvent.click(within(await row(block, text)).getByRole("button", { name: "Edit" }));
}

function functionvalueOfnativecode(block: HTMLElement, label: string): HTMLInputElement {
  return within(block).getByLabelText(label) as HTMLInputElement;
}

function saveOf(block: HTMLElement): HTMLButtonElement {
  return within(block).getByRole("button", { name: "Save" }) as HTMLButtonElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
    const type = path.split("/").pop() ?? "";
    return { data: DATA[type] ?? [] } as never;
  });
  vi.mocked(apiClient.post).mockResolvedValue({ data: {} } as never);
  vi.mocked(apiClient.patch).mockResolvedValue({ data: {} } as never);
  vi.mocked(apiClient.delete).mockResolvedValue({ data: {} } as never);
});

describe("edit financial catalog item from the screen (#2641)", () => {
  it("edit an existing account through PATCH, without deactivating or recreating", async () => {
    await build();
    const block = await section("Accounts");
    await editItem(block, "Caixa principal");

    const name = functionvalueOfnativecode(block, "Account name");
    expect(name.value).toBe("Caixa principal");
    fireEvent.change(name, { target: { value: "Caixa geral" } });
    fireEvent.click(saveOf(block));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/financeiro/catalogo/contas", {
        name: "Caixa geral",
        kind: "cash",
        id: ACCOUNT_BOX,
      }),
    );
    expect(apiClient.delete).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("edit the destination account of a payment method", async () => {
    await build();
    const block = await section("Payment methods");
    await editItem(block, "Pix →");

    expect(functionvalueOfnativecode(block, "Payment method name").value).toBe("Pix");
    expect(functionvalueOfnativecode(block, "Destination account").value).toBe(ACCOUNT_BOX);
    fireEvent.change(functionvalueOfnativecode(block, "Destination account"), { target: { value: ACCOUNT_DATABASE } });
    fireEvent.click(saveOf(block));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(
        "/api/v1/financeiro/catalogo/formas_de_pagamento",
        {
          name: "Pix",
          account_id: ACCOUNT_DATABASE,
          id: SHAPE_PIX,
        },
      ),
    );
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("edit the direction of a chart of accounts", async () => {
    await build();
    const block = await section("Chart of accounts");
    await editItem(block, "Serviços ·");

    expect(functionvalueOfnativecode(block, "Category name").value).toBe("Serviços");
    expect(functionvalueOfnativecode(block, "Income or expense").value).toBe("in");
    fireEvent.change(functionvalueOfnativecode(block, "Income or expense"), { target: { value: "out" } });
    fireEvent.click(saveOf(block));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/financeiro/catalogo/planos_de_conta", {
        name: "Serviços",
        direction: "out",
        id: PLAN_SERVICES,
      }),
    );
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("edit a commission rule with the same fields as the creation", async () => {
    await build();
    const block = await section("Commission");
    await editItem(block, "Ana Souza · 30%");

    expect(functionvalueOfnativecode(block, "Percentage").value).toBe("30");
    expect(functionvalueOfnativecode(block, "Person").value).toBe("u-ana");
    fireEvent.change(functionvalueOfnativecode(block, "Percentage"), { target: { value: "35" } });
    fireEvent.click(saveOf(block));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(
        "/api/v1/financeiro/catalogo/regras_de_comissao",
        {
          name: "Ana Souza",
          attendant_user_id: "u-ana",
          event_type_id: null,
          percent: 35,
          id: RULE_ANA,
        },
      ),
    );
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("edit a recurring entry with the same fields as the creation", async () => {
    await build();
    const block = await section("Every month");
    await editItem(block, "Rent ·");

    expect(functionvalueOfnativecode(block, "Entry name").value).toBe("Rent");
    expect(functionvalueOfnativecode(block, "Value").value).toBe("2500,00");
    expect(functionvalueOfnativecode(block, "Day of the month").value).toBe("5");
    fireEvent.change(functionvalueOfnativecode(block, "Value"), { target: { value: "3000" } });
    fireEvent.change(functionvalueOfnativecode(block, "Day of the month"), { target: { value: "10" } });
    fireEvent.click(saveOf(block));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/financeiro/catalogo/recorrencias", {
        name: "Rent",
        account_id: ACCOUNT_BOX,
        direction: "out",
        amount_cents: 300000,
        day_of_month: 10,
        id: RECURRENCE_RENTAL,
      }),
    );
    expect(apiClient.delete).not.toHaveBeenCalled();
  });

  it("in the edit, 'Decide later' REMOVE the bill from the payment method", async () => {


    await build();
    const block = await section("Payment methods");
    await editItem(block, "Pix →");
    fireEvent.change(functionvalueOfnativecode(block, "Destination account"), { target: { value: "" } });
    fireEvent.click(saveOf(block));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(
        "/api/v1/financeiro/catalogo/formas_de_pagamento",
        { name: "Pix", account_id: null, id: SHAPE_PIX },
      ),
    );
  });

  it("After saving, Commission and Recurrences exit editing mode", async () => {
    await build();
    const commission = await section("Commission");
    await editItem(commission, "Ana Souza · 30%");
    fireEvent.click(saveOf(commission));
    expect(
      await within(commission).findByRole("button", { name: "Add rule" }),
    ).toBeInTheDocument();

    const recurrences = await section("Every month");
    await editItem(recurrences, "Rent ·");
    fireEvent.click(saveOf(recurrences));
    expect(
      await within(recurrences).findByRole("button", { name: "Add" }),
    ).toBeInTheDocument();
    expect(apiClient.patch).toHaveBeenCalledTimes(2);
  });

  it("editing validation is creation validation: 1-letter name not saved", async () => {
    await build();
    const block = await section("Accounts");
    await editItem(block, "Caixa principal");

    fireEvent.change(functionvalueOfnativecode(block, "Account name"), { target: { value: "X" } });
    const button = saveOf(block);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("without manager role there is no Edit — nor Disable (control)", async () => {
    await build(false);
    const block = await section("Accounts");
    await row(block, "Caixa principal");
    expect(within(block).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(block).queryByRole("button", { name: "Disable" })).toBeNull();
    expect(within(block).queryByRole("button", { name: "Save" })).toBeNull();
  });
});
