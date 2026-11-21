import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/shell/CommandPalette", () => ({ CommandPalette: () => null }));

import { SearchTrigger } from "./SearchTrigger";

describe("lupa da busca no topo", () => {
  it("o rótulo fica na árvore de acessibilidade abaixo de md", () => {
    render(<SearchTrigger />);
    const botao = screen.getByRole("button", { name: /Search\.\.\./ });
    const rotulo = within(botao).getByText("Search...");
    const c = (rotulo.getAttribute("class") ?? "").split(/\s+/);
    expect(c).toContain("max-md:sr-only");
    // `hidden` é `display: none`: tira o texto da árvore e o botão fica sem nome.
    expect(c).not.toContain("hidden");
  });
});
