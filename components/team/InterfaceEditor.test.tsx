import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { INTERFACE_COMPLETA } from "@/lib/navigation/interface";

import { InterfaceEditor } from "./InterfaceEditor";

describe("InterfaceEditor: alvos de toque no celular", () => {
  it("seletor, resumo e cada área marcável têm 44px abaixo de md", () => {
    render(<InterfaceEditor value={INTERFACE_COMPLETA} onChange={vi.fn()} role="manager" />);
    expect(screen.getByLabelText("Interface profile")).toHaveClass("max-md:min-h-11");
    expect(screen.getByText("Customize visible areas").closest("summary")).toHaveClass("max-md:py-3");
    const caixas = screen.getAllByRole("checkbox");
    expect(caixas.length).toBeGreaterThan(0);
    for (const caixa of caixas) {
      expect(caixa.closest("label")).toHaveClass("max-md:min-h-11", "max-md:items-center");
      // `mt-1` sem prefixo desalinhava a caixa do texto centrado no celular.
      expect(caixa.className.split(/\s+/)).toEqual(["md:mt-1"]);
    }
  });
});
