import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import type { Contact } from "@/lib/types/contacts";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ country: orgCountry.valor }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({ useUpdateContact: () => useUpdate }));
vi.mock("@/hooks/tags/useDefinirCorDaEtiqueta", () => ({
  useDefinirCorDaEtiqueta: () => ({ definirCor: vi.fn(async () => true) }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [], isError: false }),
}));

const { mutateAsync, orgPais: orgCountry, useUpdate } = vi.hoisted(() => ({
  orgPais: { valor: null as string | null },
  mutateAsync: vi.fn(),
  useUpdate: { mutateAsync: vi.fn(), isPending: false },
}));

const WITHOUT_ADDRESS = {
  id: "33333333-3333-4333-8333-333333333333",
  organization_id: "22222222-2222-4222-8222-222222222222",
  name: "Ana",
  email: null,
  phone_number: null,
  birthdate: null,
  tags: [],
  custom_fields: {},
  zip_code: null,
  street: null,
  number: "120",
  complement: "apto 42",
  district: null,
  city: null,
  state: null,
} as unknown as Contact;

const CEP_OK = {
  cep: "80000-000",
  street: "Rua XV de Novembro",
  district: "Centro",
  city: "Curitiba",
  state: "PR",
};

function paint(target: Contact) {
  function Window() {
    const [openLocal, setOpen] = useState(true);
    return (
      <EditContactDialog
        contact={target}
        open={openLocal}
        onOpenChange={setOpen}
        customFieldDefs={[]}
      />
    );
  }
  render(<Window />);
}

function replyCep(status: number, body: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
    ),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  orgCountry.valor = null;
  useUpdate.mutateAsync = mutateAsync;
  mutateAsync.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CEP populating the record", () => {
  it("Fills street, district, city and state without changing number or complement", async () => {
    replyCep(200, { data: CEP_OK });
    const user = userEvent.setup();
    paint(WITHOUT_ADDRESS);

    await user.type(screen.getByLabelText("Postal code"), "80000-000");
    await user.tab();

    await waitFor(() =>
      expect(screen.getByLabelText("Street")).toHaveValue("Rua XV de Novembro"),
    );
    expect(screen.getByLabelText("Neighborhood")).toHaveValue("Centro");
    expect(screen.getByLabelText("City")).toHaveValue("Curitiba");
    expect(screen.getByLabelText("State")).toHaveValue("PR");
    expect(screen.getByLabelText("Number")).toHaveValue("120");
    expect(screen.getByLabelText("Address line 2")).toHaveValue("apto 42");
  });

  it("The populated address is what PATCH carries", async () => {
    replyCep(200, { data: CEP_OK });
    const user = userEvent.setup();
    paint(WITHOUT_ADDRESS);

    await user.type(screen.getByLabelText("Postal code"), "80000-000");
    await user.tab();
    await waitFor(() => expect(screen.getByLabelText("City")).toHaveValue("Curitiba"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      zip_code: "80000-000",
      street: "Rua XV de Novembro",
      district: "Centro",
      city: "Curitiba",
      state: "PR",
      number: "120",
      complement: "apto 42",
    });
  });

  it("A 7-digit CEP does not query and warns in the field — saving remains possible", async () => {
    const fetchStub = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: CEP_OK }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchStub);
    const user = userEvent.setup();
    paint(WITHOUT_ADDRESS);

    await user.type(screen.getByLabelText("Postal code"), "8000000");
    await user.tab();

    expect(await screen.findByText("Postal code must have 8 digits.")).toBeInTheDocument();
    expect(fetchStub).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Postal code")).toHaveValue("8000000");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({ zip_code: "8000000" });
  });

  it("A nonexistent CEP warns and does NOT prevent saving", async () => {
    replyCep(404, { error: { code: "cep_nao_encontrado", message: "Postal code not found." } });
    const user = userEvent.setup();
    paint(WITHOUT_ADDRESS);

    await user.type(screen.getByLabelText("Postal code"), "99999-999");
    await user.tab();

    expect(await screen.findByText("Postal code not found.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  });

  it("Passing through CEP without changes neither queries nor rewrites typed values", async () => {
    replyCep(200, { data: CEP_OK });
    const user = userEvent.setup();
    paint({
      ...WITHOUT_ADDRESS,
      zip_code: "80000-000",
      street: "Rua XV de Novembro, bloco B",
      district: "Centro Histórico",
      city: "Curitiba",
      state: "PR",
    });

    await user.click(screen.getByLabelText("Postal code"));
    await user.tab();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Street")).toHaveValue("Rua XV de Novembro, bloco B");
    expect(screen.getByLabelText("Neighborhood")).toHaveValue("Centro Histórico");
  });

  it("An organization outside Brasil does not query the postal code or receive a CEP notice", async () => {
    orgCountry.valor = "PT";
    replyCep(200, { data: CEP_OK });
    const user = userEvent.setup();
    paint(WITHOUT_ADDRESS);

    await user.type(screen.getByLabelText("Postal code"), "1000-001");
    await user.tab();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(screen.queryByText("Postal code must have 8 digits.")).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});
