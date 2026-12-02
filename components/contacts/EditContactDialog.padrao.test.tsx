import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import type { CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";
import type { Contact } from "@/lib/types/contacts";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ country: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({ useUpdateContact: () => useUpdate }));
vi.mock("@/hooks/tags/useDefinirCorDaEtiqueta", () => ({
  useDefinirCorDaEtiqueta: () => ({ definirCor: vi.fn(async () => true) }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [], isError: false }),
}));
const { mutateAsync, useUpdate } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  useUpdate: { mutateAsync: vi.fn(), isPending: false },
}));

const FIELD_AGES = {
  key: "idades",
  label: "Idades das crianças",
  type: "text" as const,
  padrao: "^\\d{1,2}(,\\d{1,2})*$",
  mensagem_padrao: "Use só números separados por vírgula, ex.: 2,9",
};

const contactLocal = {
  id: "33333333-3333-4333-8333-333333333333",
  organization_id: "22222222-2222-4222-8222-222222222222",
  name: "Ana",
  email: null,
  phone_number: null,
  birthdate: null,
  tags: [],
  custom_fields: {},
} as unknown as Contact;

function paint(fields: CustomFieldDef[] = [FIELD_AGES], target: Contact = contactLocal) {
  function Window() {
    const [openLocal, setOpen] = useState(true);
    return (
      <EditContactDialog
        contact={target}
        open={openLocal}
        onOpenChange={setOpen}
        customFieldDefs={fields}
      />
    );
  }
  render(<Window />);
}

beforeEach(() => {
  vi.clearAllMocks();
  useUpdate.mutateAsync = mutateAsync;
  mutateAsync.mockResolvedValue({});
});

describe("Submit rejects a value outside the pattern", () => {
  it("Saving an invalid value does not send PATCH and shows the FIELD'S message", async () => {
    const user = userEvent.setup();
    paint();

    await user.type(screen.getByLabelText("Idades das crianças"), "dois");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync, "o payload torto saiu da tela mesmo com a régua").not.toHaveBeenCalled();
    const notices = screen.getAllByRole("alert").map((n) => n.textContent);
    expect(notices.join(" ")).toContain("Use só números separados por vírgula, ex.: 2,9");
    expect(notices.join(" ")).not.toContain("Value does not match the expected format for this field.");
  });

  it("A value within the pattern proceeds and PATCH occurs", async () => {
    const user = userEvent.setup();
    paint();

    await user.type(screen.getByLabelText("Idades das crianças"), "2,9");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { idades: "2,9" },
    });
  });

  it("A field WITHOUT `padrao` saves what was typed — unchanged behavior", async () => {
    const user = userEvent.setup();
    paint([{ key: "observacao", label: "Note", type: "text" }]);

    await user.type(screen.getByLabelText("Note"), "dois e meio, com espaço");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { observacao: "dois e meio, com espaço" },
    });
  });

  it("A broken configured regex rejects with the PATTERN message without crashing the dialog", async () => {
    const user = userEvent.setup();
    expect(() =>
      paint([{ key: "idades", label: "Idades", type: "text", padrao: "^\\d{1,2(" }]),
    ).not.toThrow();

    await user.type(screen.getByLabelText("Idades"), "2,9");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).not.toHaveBeenCalled();
    const noticesLocal = screen
      .getAllByRole("alert")
      .map((n) => n.textContent)
      .join(" ");
    expect(noticesLocal).toContain("Invalid pattern configured for this field:");
  });
});

const AGES_HIDDEN = {
  ...FIELD_AGES,
  mostrar_quando: { campo: "tem_criancas", operador: "igual" as const, valor: "sim" },
};
const HAS_CHILDREN = { key: "tem_criancas", label: "Tem crianças", type: "text" as const };

function withFields(fieldsLocal: Record<string, unknown>): Contact {
  return { ...contactLocal, custom_fields: fieldsLocal } as unknown as Contact;
}

describe("The client gate judges only changes (#2814)", () => {
  it("A hidden field with an invalid value does NOT block a name change", async () => {
    const user = userEvent.setup();
    paint([HAS_CHILDREN, AGES_HIDDEN], withFields({ tem_criancas: "nao", idades: "dois" }));

    expect(screen.queryByLabelText("Idades das crianças"), "o campo devia estar escondido").toBeNull();

    await user.type(screen.getByLabelText("Name"), " Ana Maria");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync, "a troca do nome tinha de sair").toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { tem_criancas: "nao", idades: "dois" },
    });
  });

  it("A value CHANGED to violate the pattern remains blocked", async () => {
    const user = userEvent.setup();
    paint([FIELD_AGES], withFields({ idades: "2,9" }));

    const field = screen.getByLabelText("Idades das crianças");
    await user.clear(field);
    await user.type(field, "dois");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync, "o valor torto saiu da tela").not.toHaveBeenCalled();
    const noticesLocal2 = screen.getAllByRole("alert").map((n) => n.textContent).join(" ");
    expect(noticesLocal2).toContain("Use só números separados por vírgula, ex.: 2,9");
  });

  it("Editing through the contact list without `customFieldDefs` changes the name and preserves the map", async () => {
    const user = userEvent.setup();
    paint([], withFields({ idades: "dois" }));

    expect(screen.queryByLabelText("Idades das crianças")).toBeNull();
    await user.type(screen.getByLabelText("Name"), " Ana Maria");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { idades: "dois" },
    });
  });
});

