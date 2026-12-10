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

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ProductsClient } from "@/app/app/products/_client";
import type { Product } from "@/lib/schemas/products";

function product(over: Partial<Product> = {}): Product {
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

const TEXTS = { titulo: "Products", subtitulo: "", vazio: "", vazioDica: "" };

function build(items: Product[]) {
  render(
    <ProductsClient
      inicial={items}
      total={items.length}
      pagina={1}
      porPagina={50}
      buscaInicial=""
      urlsDasFotos={{}}
      podeEditar={false}
      textos={TEXTS}
    />,
  );
}


const withoutNbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");

function priceInScreen(code: string): string {
  const row = screen.getByTestId(`produto-${code}`);
  const price = row.querySelector(".tabular-nums");
  return withoutNbsp(price?.textContent ?? "");
}

describe("the catalog price in the store's currency", () => {
  it("write the Mexican peso as someone who sells it in Mexico reads it", () => {
    build([product({ codigo: "MX1", moeda: "MXN", preco_cents: 24990 })]);


    expect(priceInScreen("MX1")).toBe("$249.90");
  });

  it("does not change what the Brazilian store owner already saw", () => {
    build([product({ codigo: "BR1", moeda: "BRL", preco_cents: 549900 })]);

    expect(priceInScreen("BR1")).toBe("R$ 5.499,00");
  });

  it("each line accounts for its own currency", () => {
    build([
      product({ id: "a", codigo: "BR1", moeda: "BRL", preco_cents: 24990 }),
      product({ id: "b", codigo: "MX1", moeda: "MXN", preco_cents: 24990 }),
    ]);

    expect(priceInScreen("BR1")).toBe("R$ 249,90");
    expect(priceInScreen("MX1")).toBe("$249.90");
  });
});
