import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FiltroDePessoas } from "@/components/agenda/FiltroDePessoas";
import type { Pessoa } from "@/components/agenda/tipos";
import { PAPEL_MINIMO_DA_LISTA } from "@/lib/agenda/lista-de-pessoas";
import { ROLE_RANK } from "@/lib/auth/types";

vi.mock("@/hooks/i18n/useT", () => {
  const traduzir = (texto: string) => texto;
  return { useT: () => Object.assign(traduzir, { t: traduzir }) };
});

afterEach(cleanup);

const ANA: Pessoa = { id: "ana", nome: "Ana Prado", trilha: 1 };
const BRUNO: Pessoa = { id: "bruno", nome: "Bruno Lima", trilha: 2 };
const EQUIPE = [ANA, BRUNO];

describe("FiltroDePessoas — 'todos' é o padrão", () => {
  it("nasce em 'todos': nenhum botão pressionado e nenhum 'Todos' para voltar", () => {
    render(<FiltroDePessoas pessoas={EQUIPE} isolada={null} onIsolar={vi.fn()} />);

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("todos");
    expect(screen.getByTestId("botao-pessoa-ana").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("botao-pessoa-bruno").getAttribute("aria-pressed")).toBe("false");
    // Só faz sentido oferecer "Todos" quando há alguém isolado.
    expect(screen.queryByTestId("botao-todos")).toBeNull();
  });

  it("clicar numa pessoa pede ISOLAR aquela pessoa", async () => {
    const onIsolar = vi.fn();
    render(<FiltroDePessoas pessoas={EQUIPE} isolada={null} onIsolar={onIsolar} />);

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));

    expect(onIsolar).toHaveBeenCalledWith("ana");
  });

  it("com uma pessoa isolada, ela aparece pressionada e 'Todos' volta à lista cheia", async () => {
    const onIsolar = vi.fn();
    render(<FiltroDePessoas pessoas={EQUIPE} isolada={ANA.id} onIsolar={onIsolar} />);

    expect(screen.getByTestId("filtro-de-pessoas").getAttribute("data-isolada")).toBe("ana");
    expect(screen.getByTestId("botao-pessoa-ana").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("botao-pessoa-bruno").getAttribute("aria-pressed")).toBe("false");

    await userEvent.click(screen.getByTestId("botao-todos"));
    expect(onIsolar).toHaveBeenCalledWith(null);
  });

  it("clicar de novo na pessoa isolada também volta para 'todos'", async () => {
    const onIsolar = vi.fn();
    render(<FiltroDePessoas pessoas={EQUIPE} isolada={ANA.id} onIsolar={onIsolar} />);

    await userEvent.click(screen.getByTestId("botao-pessoa-ana"));
    expect(onIsolar).toHaveBeenCalledWith(null);
  });
});

describe("FiltroDePessoas — quando a opção NÃO deve existir", () => {
  it("lista vazia (o 403 de /api/v1/agenda/pessoas): nenhum filtro na tela", () => {
    render(<FiltroDePessoas pessoas={[]} isolada={null} onIsolar={vi.fn()} />);
    expect(screen.queryByTestId("filtro-de-pessoas")).toBeNull();
  });

  it("equipe de uma pessoa: filtrar não é escolher — o componente não desenha", () => {
    render(<FiltroDePessoas pessoas={[ANA]} isolada={null} onIsolar={vi.fn()} />);
    expect(screen.queryByTestId("filtro-de-pessoas")).toBeNull();
  });

  it("viewer está ABAIXO do piso da lista: o 403 é o que esconde a opção", () => {
    expect(ROLE_RANK.viewer).toBeLessThan(ROLE_RANK[PAPEL_MINIMO_DA_LISTA]);
    expect(PAPEL_MINIMO_DA_LISTA).toBe("agent");
  });
});
