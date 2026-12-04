import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FichasDoModulo } from "./FichasDoModulo";

const fetchFake = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchFake);
});
afterEach(cleanup);

const response = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);

const FIELDS = [
  { slug: "dente", tipo: "inteiro" as const },
  { slug: "condicao", tipo: "texto" as const },
  { slug: "valor", tipo: "dinheiro" as const },
];

function withRecords(records: Record<string, unknown>[]) {
  fetchFake.mockReturnValue(
    response({ data: { rotulo: { "pt-BR": "Odontograma" }, campos: FIELDS, fichas: records } }),
  );
}

describe("Module records", () => {
  it("Shows the author-declared label and values for each record", async () => {
    withRecords([{ id: "f1", dente: 11, condicao: "restaurado", valor_cents: 12500, valor_moeda: "BRL" }]);

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />);

    expect(await screen.findByText("Odontograma")).toBeTruthy();
    expect(screen.getByText("11")).toBeTruthy();
    expect(screen.getByText("restaurado")).toBeTruthy();
  });

  it("Money appears formatted, never as an integer number of cents", async () => {
    withRecords([{ id: "f1", dente: 11, condicao: "restaurado", valor_cents: 12500, valor_moeda: "BRL" }]);

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />);

    await waitFor(() => expect(screen.getByText(/125\.00/)).toBeTruthy());
    expect(screen.queryByText("12500")).toBeNull();
  });

  it("Without records, the panel is NOT rendered — no title, sentence or table", async () => {
    withRecords([]);

    const { container } = render(
      <FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />,
    );

    await waitFor(() => expect(fetchFake).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector("[data-carregando]")).toBeNull());

    expect(screen.queryByText(/nada guardado|nenhum registro/i)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Odontograma")).toBeNull();
  });

  it("⭐ 404 renders NOTHING — neither failure notice nor module name", async () => {
    fetchFake.mockReturnValue(response({ error: { code: "not_found" } }, 404));

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />);

    await waitFor(() => expect(fetchFake).toHaveBeenCalled());
    expect(screen.queryByText(/We couldn't load/i)).toBeNull();
    expect(screen.queryByText("Odontograma")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("Read failure warns without crashing the contact record", async () => {
    fetchFake.mockReturnValue(response({ error: { code: "upstream_unavailable" } }, 503));

    render(
      <div>
        <p>Resto da ficha</p>
        <FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />
      </div>,
    );

    expect(await screen.findByText(/We couldn't load/i)).toBeTruthy();
    expect(screen.getByText("Resto da ficha")).toBeTruthy();
  });

  it("The request carries the record contact and never asks for the organization", async () => {
    withRecords([]);

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c-42" />);

    await waitFor(() => expect(fetchFake).toHaveBeenCalled());
    const url = String(fetchFake.mock.calls[0]![0]);
    expect(url).toContain("/api/v1/modulos/odontograma/marcacao");
    expect(url).toContain("contato=c-42");
    expect(url).not.toContain("organization");
  });
});
