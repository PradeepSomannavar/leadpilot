import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { post: vi.fn(), patch: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
// A tradução não é o assunto deste arquivo: a chave em português é o texto.
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ProdutosClient } from "@/app/app/products/_client";
import type { Produto } from "@/lib/schemas/produtos";

function produto(over: Partial<Produto> = {}): Produto {
  return {
    capacidade: null,
    id: "11111111-1111-4111-8111-111111111111",
    codigo: "IP15",
    nome: "iPhone 15",
    descricao: null,
    marca: null,
    categoria: null,
    preco_cents: 24990,
    moeda: "BRL",
    custo_cents: null,
    controla_estoque: false,
    quantidade: 0,
    ativo: true,
    origem: "manual",
    imagem_url: null,
    fotos: [],
    updated_at: "2026-09-03T00:00:00.000Z",
    ...over,
  };
}

const TEXTOS = { titulo: "Products", subtitulo: "", vazio: "", vazioDica: "" };

function montar(itens: Produto[]) {
  render(
    <ProdutosClient
      inicial={itens}
      total={itens.length}
      pagina={1}
      porPagina={50}
      buscaInicial=""
      urlsDasFotos={{}}
      podeEditar={false}
      textos={TEXTOS}
    />,
  );
}

/** O `Intl` emite NBSP (U+00A0) ou narrow NBSP (U+202F) entre símbolo e número. */
const semNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

function precoNaTela(codigo: string): string {
  const linha = screen.getByTestId(`produto-${codigo}`);
  const preco = linha.querySelector(".tabular-nums");
  return semNbsp(preco?.textContent ?? "");
}

describe("o preço do catálogo na moeda da loja", () => {
  it("escreve o peso mexicano como quem vende no México lê", () => {
    montar([produto({ codigo: "MX1", moeda: "MXN", preco_cents: 24990 })]);

    // Ponto decimal e cifrão — não `MXN 249,90`, que era o que a tela mostrava.
    expect(precoNaTela("MX1")).toBe("$249.90");
  });

  it("não muda o que o lojista brasileiro já via", () => {
    montar([produto({ codigo: "BR1", moeda: "BRL", preco_cents: 549900 })]);

    expect(precoNaTela("BR1")).toBe("R$ 5.499,00");
  });

  it("cada linha responde pela própria moeda", () => {
    montar([
      produto({ id: "a", codigo: "BR1", moeda: "BRL", preco_cents: 24990 }),
      produto({ id: "b", codigo: "MX1", moeda: "MXN", preco_cents: 24990 }),
    ]);

    expect(precoNaTela("BR1")).toBe("R$ 249,90");
    expect(precoNaTela("MX1")).toBe("$249.90");
  });
});
