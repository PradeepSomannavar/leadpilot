import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

import { SQL_MYSQL_CREATE_AND_GRANT_VIEW, SQL_MYSQL_CREATE_USER } from "@/lib/external-db/guia-de-acesso";

import { HowToCreateAccess } from "./HowToCreateAccess";

describe("ComoCriarAcesso", () => {
  it("MySQL shows the guide with both command blocks", () => {
    const { container } = render(<HowToCreateAccess motor="mysql" />);
    expect(screen.getByTestId("como-criar-acesso")).toBeTruthy();
    expect(screen.getByText("How to create read-only access (quick guide)")).toBeTruthy();
    expect(container.textContent).toContain(SQL_MYSQL_CREATE_USER);
    expect(container.textContent).toContain(SQL_MYSQL_CREATE_AND_GRANT_VIEW);
  });

  it("PostgreSQL does not show it (there is no verified command for it)", () => {
    const { container } = render(<HowToCreateAccess motor="postgres" />);
    expect(container.firstChild).toBeNull();
  });
});
