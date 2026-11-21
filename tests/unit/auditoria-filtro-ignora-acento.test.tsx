import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import { AuditFiltersAdmin } from "@/components/admin/audit/AuditFiltersAdmin";

const EMPRESAS = [
  { id: "t1", slug: "empresa-1", display_name: "Exclusão Fiscal" },
  { id: "t2", slug: "empresa-2", display_name: "Clínica São João" },
];

function montar() {
  render(<AuditFiltersAdmin filters={{}} onChange={vi.fn()} tenants={EMPRESAS} />);
}

async function buscar(termo: string) {
  fireEvent.click(screen.getByRole("button", { name: "Tenants" }));
  const campo = await screen.findByPlaceholderText("Search...");
  fireEvent.change(campo, { target: { value: termo } });
  return campo;
}

afterEach(cleanup);

describe('Auditoria: "exclusao" acha a opção "Exclusão"', () => {
  it("sem acento, a empresa acentuada continua sugerida — e só ela", async () => {
    montar();
    await buscar("exclusao");
    expect(screen.getByRole("button", { name: "Exclusão Fiscal (empresa-1)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Clínica São João/ })).toBeNull();
  });

  it("termo que não existe continua devolvendo nenhum resultado", async () => {
    montar();
    await buscar("financeiro");
    expect(screen.getByText("No results")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Exclusão Fiscal/ })).toBeNull();
  });
});
