import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FichasDoModulo } from "./FichasDoModulo";

const fetchFalso = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchFalso);
});
afterEach(cleanup);

const resposta = (body: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);

const CAMPOS = [
  { slug: "dente", tipo: "inteiro" as const },
  { slug: "condicao", tipo: "texto" as const },
  { slug: "valor", tipo: "dinheiro" as const },
];

function comFichas(fichas: Record<string, unknown>[]) {
  fetchFalso.mockReturnValue(
    resposta({ data: { rotulo: { "pt-BR": "Odontograma" }, campos: CAMPOS, fichas } }),
  );
}

describe("FichasDoModulo", () => {
  it("mostra o rótulo que o autor declarou, e os valores de cada ficha", async () => {
    comFichas([{ id: "f1", dente: 11, condicao: "restaurado", valor_cents: 12500, valor_moeda: "BRL" }]);

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />);

    expect(await screen.findByText("Odontograma")).toBeTruthy();
    expect(screen.getByText("11")).toBeTruthy();
    expect(screen.getByText("restaurado")).toBeTruthy();
  });

  it("dinheiro aparece formatado, nunca o inteiro de centavos", async () => {
    comFichas([{ id: "f1", dente: 11, condicao: "restaurado", valor_cents: 12500, valor_moeda: "BRL" }]);

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />);

    await waitFor(() => expect(screen.getByText(/125\.00/)).toBeTruthy());
    expect(screen.queryByText("12500")).toBeNull();
  });

  it("sem nenhuma ficha, o painel NÃO é desenhado — nem título, nem frase, nem tabela", async () => {
    comFichas([]);

    const { container } = render(
      <FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />,
    );

    // Espera a leitura terminar antes de afirmar ausência: sem isto o teste
    // passaria só por estar medindo o estado de carregamento.
    await waitFor(() => expect(fetchFalso).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector("[data-carregando]")).toBeNull());

    expect(screen.queryByText(/nada guardado|nenhum registro/i)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Odontograma")).toBeNull();
  });

  it("⭐ 404 não desenha NADA — nem o aviso de falha, nem o nome do módulo", async () => {
    fetchFalso.mockReturnValue(resposta({ error: { code: "not_found" } }, 404));

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />);

    await waitFor(() => expect(fetchFalso).toHaveBeenCalled());
    expect(screen.queryByText(/We couldn't load/i)).toBeNull();
    expect(screen.queryByText("Odontograma")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("quando a leitura falha, avisa e NÃO derruba a ficha do contato", async () => {
    fetchFalso.mockReturnValue(resposta({ error: { code: "upstream_unavailable" } }, 503));

    render(
      <div>
        <p>Resto da ficha</p>
        <FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c1" />
      </div>,
    );

    expect(await screen.findByText(/We couldn't load/i)).toBeTruthy();
    // O que importa: o conteúdo ao lado continua lá.
    expect(screen.getByText("Resto da ficha")).toBeTruthy();
  });

  it("o pedido leva o contato da ficha, e nunca pede a organização", async () => {
    comFichas([]);

    render(<FichasDoModulo modulo="odontograma" objeto="marcacao" contatoId="c-42" />);

    await waitFor(() => expect(fetchFalso).toHaveBeenCalled());
    const url = String(fetchFalso.mock.calls[0]![0]);
    expect(url).toContain("/api/v1/modulos/odontograma/marcacao");
    expect(url).toContain("contato=c-42");
    // A organização é da sessão. Se a tela a mandasse, a rota teria de escolher em quem confiar.
    expect(url).not.toContain("organization");
  });
});
