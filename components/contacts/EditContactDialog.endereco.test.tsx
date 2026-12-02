import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EditContactDialog } from "@/components/contacts/EditContactDialog";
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

const withAddress = {
  id: "33333333-3333-4333-8333-333333333333",
  organization_id: "22222222-2222-4222-8222-222222222222",
  name: "Ana",
  email: null,
  phone_number: null,
  birthdate: null,
  tags: [],
  custom_fields: {},
  zip_code: "80000-000",
  street: "Rua XV de Novembro",
  number: "120",
  complement: "apto 42",
  district: "Centro",
  city: "Curitiba",
  state: "PR",
} as unknown as Contact;

function paint(target: Contact) {
  function Window() {
    const [openLocal, setOpen] = useState(true);
    return (
      <EditContactDialog contact={target} open={openLocal} onOpenChange={setOpen} customFieldDefs={[]} />
    );
  }
  render(<Window />);
}

beforeEach(() => {
  vi.clearAllMocks();
  useUpdate.mutateAsync = mutateAsync;
  mutateAsync.mockResolvedValue({});
});

describe("Address through the record", () => {
  it("Deleting only the complement sends complement: null and preserves the rest", async () => {
    const user = userEvent.setup();
    paint(withAddress);

    await user.clear(screen.getByLabelText("Address line 2"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    const payload = mutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.complement).toBeNull();
    expect(payload).toMatchObject({ street: "Rua XV de Novembro", city: "Curitiba", state: "PR" });
  });

  it("A previously empty field does not enter the payload", async () => {
    const user = userEvent.setup();
    paint({ ...withAddress, complement: null } as unknown as Contact);

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty("complement");
  });

  it("A three-letter state code is rejected in Portuguese without PATCH", async () => {
    const user = userEvent.setup();
    paint(withAddress);

    await user.clear(screen.getByLabelText("State"));
    await user.type(screen.getByLabelText("State"), "PAR");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(mutateAsync).not.toHaveBeenCalled();
    const notices = screen.getAllByRole("alert").map((n) => n.textContent).join(" ");
    expect(notices).toContain("State with 2 letters (e.g.: SP)");
  });
});
