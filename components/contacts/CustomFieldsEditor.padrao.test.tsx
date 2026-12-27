import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CustomFieldsEditor } from "@/components/contacts/CustomFieldsEditor";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ country: null }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

const AGES = {
  key: "idades",
  label: "Idades das crianças",
  type: "text" as const,
  padrao: "^\\d{1,2}(,\\d{1,2})*$",
  mensagem_padrao: "Use só números separados por vírgula, ex.: 2,9",
};

function paint(fields: Parameters<typeof CustomFieldsEditor>[0]["fields"]) {
  function Window() {
    const [valueLocal, setValue] = useState<Record<string, unknown>>({});
    return <CustomFieldsEditor fields={fields} value={valueLocal} onChange={setValue} mode="contact" />;
  }
  render(<Window />);
}

describe("The field message becomes a form error", () => {
  it("Typing an invalid format shows the FIELD'S `mensagem_padrao` with an error role", async () => {
    const user = userEvent.setup();
    paint([AGES]);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Idades das crianças"), "dois");

    const error = screen.getByRole("alert");
    expect(error).toHaveTextContent("Use só números separados por vírgula, ex.: 2,9");
    expect(error).not.toHaveTextContent("Value does not match the expected format for this field.");
  });

  it("A value matching the pattern clears the error", async () => {
    const user = userEvent.setup();
    paint([AGES]);

    await user.type(screen.getByLabelText("Idades das crianças"), "dois");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Idades das crianças"));
    await user.type(screen.getByLabelText("Idades das crianças"), "2,9");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Without configured `mensagem_padrao`, a generic complete sentence appears", async () => {
    const user = userEvent.setup();
    paint([{ key: "localizador", label: "Localizador", type: "text", padrao: "^[A-Z0-9]{6}$" }]);

    await user.type(screen.getByLabelText("Localizador"), "abc");

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Value does not match the expected format for this field.",
    );
  });
});

describe("A field without a pattern stays unrestricted — byte-for-byte unchanged", () => {
  it("Arbitrary text in a field without `padrao` generates no error", async () => {
    const user = userEvent.setup();
    paint([{ key: "observacao", label: "Note", type: "text" }]);

    await user.type(screen.getByLabelText("Note"), "livre, com números 123 e ç cã");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("`mensagem_padrao` alone without `padrao` restricts nothing", async () => {
    const user = userEvent.setup();
    paint([{ key: "obs", label: "Note", type: "text", mensagem_padrao: "só números" }]);

    await user.type(screen.getByLabelText("Note"), "texto qualquer");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Invalid configured regex — the screen neither crashes nor approves everything", () => {
  it("Opens, rejects and reports an invalid PATTERN, not an incorrect value", async () => {
    const user = userEvent.setup();
    expect(() =>
      paint([{ key: "idades", label: "Idades", type: "text", padrao: "^\\d{1,2(" }]),
    ).not.toThrow();

    await user.type(screen.getByLabelText("Idades"), "2,9");

    const errorLocal = screen.getByRole("alert");
    expect(errorLocal).toHaveTextContent("Invalid pattern configured for this field:");
    expect(errorLocal).not.toHaveTextContent("Use só números");
  });
});
