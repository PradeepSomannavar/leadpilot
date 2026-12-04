import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";

vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrg: () => ({ country: null }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { CustomFieldsEditor } from "@/components/contacts/CustomFieldsEditor";

const ROOT = process.cwd();
const source = (file: string) => readFileSync(join(ROOT, file), "utf8");


const SETTINGS = {
  fields: [
    { key: "cor_favorita", label: "Cor favorita", type: "text", escopo: "contato" },
    { key: "prazo_do_negocio", label: "Prazo do negócio", type: "date", escopo: "negocio" },
    { key: "endereco_de_sempre", label: "Endereço de sempre", type: "text" },
  ],
};

afterEach(cleanup);

describe("the contact field does not leak onto the card (issue #2791)", () => {
  it("the contact form shows the contact field and NOT the business field", () => {
    render(
      <CustomFieldsEditor
        mode="contact"
        fields={camposPorEscopo(camposDoFunil(SETTINGS), "contato")}
        value={{}}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText("Cor favorita")).toBeTruthy();
    expect(screen.queryByText("Prazo do negócio")).toBeNull();

    expect(screen.queryByText("Endereço de sempre")).toBeNull();
  });

  it("the card/dossier shows the business fields (with and without scope) and NOT the contact field", () => {
    render(
      <CustomFieldsEditor
        mode="lead"
        fields={camposPorEscopo(camposDoFunil(SETTINGS), "negocio")}
        value={{}}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText("Prazo do negócio")).toBeTruthy();
    expect(screen.getByText("Endereço de sempre")).toBeTruthy();
    expect(screen.queryByText("Cor favorita")).toBeNull();
  });
});

describe("the wiring: each screen asks for the right scope (issue #2791)", () => {
  it("the contact form filters by `contato`", () => {
    const file = source("app/app/contacts/[id]/_client.tsx");
    expect(file).toContain('camposPorEscopo(');
    expect(file).toContain('"contato"');
  });

  it("the board card, calendar and inbox summary filter by `negocio`", () => {
    for (const file of [
      "components/kanban/KanbanBoard.tsx",
      "components/kanban/CalendarioDoFunil.tsx",
      "app/api/v1/contacts/[id]/crm-summary/route.ts",
    ]) {
      const text = source(file);
      expect(text).toContain("camposPorEscopo(");
      expect(text).toContain('"negocio"');
    }
  });
});
