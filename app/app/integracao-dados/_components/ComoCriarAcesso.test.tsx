import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import { SQL_MYSQL_CRIAR_E_LIBERAR_VIEW, SQL_MYSQL_CRIAR_USUARIO } from "@/lib/external-db/guia-de-acesso";

import { ComoCriarAcesso } from "./ComoCriarAcesso";

describe("ComoCriarAcesso", () => {
  it("MySQL shows the guide with both command blocks", () => {
    const { container } = render(<ComoCriarAcesso motor="mysql" />);
    expect(screen.getByTestId("como-criar-acesso")).toBeTruthy();
    expect(screen.getByText("How to create read-only access (quick guide)")).toBeTruthy();
    expect(container.textContent).toContain(SQL_MYSQL_CRIAR_USUARIO);
    expect(container.textContent).toContain(SQL_MYSQL_CRIAR_E_LIBERAR_VIEW);
  });

  it("PostgreSQL does not show it (there is no verified command for it)", () => {
    const { container } = render(<ComoCriarAcesso motor="postgres" />);
    expect(container.firstChild).toBeNull();
  });
});
