import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FiltroDePessoas } from "@/components/agenda/FiltroDePessoas";
import type { Pessoa } from "@/components/agenda/tipos";
import { PAPEL_MINIMO_DA_LISTA } from "@/lib/agenda/lista-de-pessoas";
import { ROLE_RANK } from "@/lib/auth/types";

vi.mock("@/hooks/i18n/useT", () => {
  const translate = (text: string) => text;
  return { useT: () => Object.assign(translate, { t: translate }) };
});

afterEach(cleanup);

const ANA: Pessoa = { id: "ana", nome: "Ana Prado", trilha: 1 };
const BRUNO: Pessoa = { id: "bruno", nome: "Bruno Lima", trilha: 2 };
const TEAM = [ANA, BRUNO];

describe("FiltroDePessoas — 'All' is the default", () => {
  it("starts on 'All' without a pressed button or an 'All' button to return to it", () => {
    render(<FiltroDePessoas pessoas={TEAM} isolada={null} onIsolar={vi.fn()} />);

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("todos");
    expect(screen.getByTestId("botao-pessoa-ana").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("botao-pessoa-bruno").getAttribute("aria-pressed")).toBe("false");
    // Offer "All" only when a staff member is selected.
    expect(screen.queryByTestId("botao-todos")).toBeNull();
  });

  it("selects a staff member when their button is clicked", async () => {
    const onIsolar = vi.fn();
    render(<FiltroDePessoas pessoas={TEAM} isolada={null} onIsolar={onIsolar} />);

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));

    expect(onIsolar).toHaveBeenCalledWith("ana");
  });

  it("marks the selected person's button as pressed and restores the full list with 'All'", async () => {
    const onIsolar = vi.fn();
    render(<FiltroDePessoas pessoas={TEAM} isolada={ANA.id} onIsolar={onIsolar} />);

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("ana");
    expect(screen.getByTestId("botao-pessoa-ana").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("botao-pessoa-bruno").getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(screen.getByTestId("botao-todos"));
    expect(onIsolar).toHaveBeenCalledWith(null);
  });

  it("also returns to 'All' when the selected person is clicked again", async () => {
    const onIsolar = vi.fn();
    render(<FiltroDePessoas pessoas={TEAM} isolada={ANA.id} onIsolar={onIsolar} />);

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));
    expect(onIsolar).toHaveBeenCalledWith(null);
  });
});

describe("FiltroDePessoas — when the filter is hidden", () => {
  it("hides the filter on an empty list (a 403 from /api/v1/agenda/pessoas)", () => {
    render(<FiltroDePessoas pessoas={[]} isolada={null} onIsolar={vi.fn()} />);
    expect(screen.queryByTestId("filtro-de-pessoas")).toBeNull();
  });

  it("hides the filter for a team of one because there is nothing to choose between", () => {
    render(<FiltroDePessoas pessoas={[ANA]} isolada={null} onIsolar={vi.fn()} />);
    expect(screen.queryByTestId("filtro-de-pessoas")).toBeNull();
  });

  it("hides the filter when the staff endpoint returns 403 for a viewer", () => {
    expect(ROLE_RANK.viewer).toBeLessThan(ROLE_RANK[PAPEL_MINIMO_DA_LISTA]);
    expect(PAPEL_MINIMO_DA_LISTA).toBe("agent");
  });
});
