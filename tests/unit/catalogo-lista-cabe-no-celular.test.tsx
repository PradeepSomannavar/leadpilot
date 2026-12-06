import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn(), patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ProdutosClient } from "@/app/app/products/_client";
import { formatCents } from "@/lib/money";
import type { Product } from "@/lib/schemas/produtos";

const TEXTS = { titulo: "Products", subtitulo: "", vazio: "vazio", vazioDica: "" };

function product(over: Partial<Product> = {}): Product {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    codigo: "IP15",
    nome: "iPhone 15",
    descricao: null,
    marca: null,
    categoria: null,
    capacidade: null,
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

function screenLocal(p: Product, canEdit = true) {
  return render(
    <ProdutosClient
      inicial={[p]}
      total={1}
      pagina={1}
      porPagina={1}
      buscaInicial=""
      urlsDasFotos={{}}
      podeEditar={canEdit}
      textos={TEXTS}
    />,
  );
}

function row(): HTMLElement {
  return screen.getByTestId("produto-IP15").firstElementChild as HTMLElement;
}


function actions(): HTMLElement {
  return screen.getByTestId("alternar-IP15").parentElement as HTMLElement;
}


function classes(el: Element): string[] {
  return [...new Set(el.className.split(/\s+/).filter(Boolean))];
}


function withoutPhone(tokens: string[]): string[] {
  return tokens.filter((c) => !c.startsWith("max-md:"));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the product line breaks instead of overflowing on the cell phone", () => {
  it("below md the line accepts breaking — otherwise the name is squeezed to 0 px", () => {
    screenLocal(product());

    const tokens = classes(row());
    expect(tokens).toContain("max-md:flex-wrap");


    expect(tokens).toEqual(expect.arrayContaining(["max-md:gap-x-3", "max-md:gap-y-1"]));
  });

  it("the shares descend as a whole group and, if there is still space left, they break between themselves", () => {
    screenLocal(product());

    const group = actions();


    expect(group).not.toBe(row());
    expect(classes(group)).toEqual(
      expect.arrayContaining(["max-md:w-full", "max-md:flex-wrap", "max-md:justify-end"]),
    );


    for (const label of ["Edit", "Photos (0)", "Disable"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
      expect(group.contains(screen.getByRole("button", { name: label }))).toBe(true);
    }
  });

  it("the name and price remain in the first row, with the name in a flexible column", () => {
    const p = product();
    screenLocal(p);



    const name = screen.getByText(p.nome);


    const column = name.parentElement as HTMLElement;
    expect(classes(column)).toEqual(expect.arrayContaining(["min-w-0", "flex-1"]));
    expect(column.parentElement).toBe(row());
    expect(name).toHaveClass("truncate");


    const expected = formatCents(p.preco_cents, p.moeda).replace(/\s/g, " ");
    const price = screen.getByText(
      (_, el) =>
        el?.tagName === "SPAN" && (el.textContent ?? "").replace(/\u00a0/g, " ") === expected,
    );
    expect(price.parentElement).toBe(row());
    expect(classes(price)).toContain("shrink-0");
  });

  it("from md upwards the line is exactly the same as before: no single column on the desktop", () => {
    screenLocal(product());



    expect(withoutPhone(classes(row()))).toEqual(["flex", "items-center", "gap-4", "p-3"]);
    expect(withoutPhone(classes(actions()))).toEqual(["flex", "items-center", "gap-4"]);


    for (const token of [...classes(row()), ...classes(actions())]) {
      expect(["flex-col", "w-full", "flex-wrap", "justify-end", "gap-y-1"]).not.toContain(token);
    }
  });

  it("without editing permission, the line does not gain an action group — but it continues to break", () => {
    screenLocal(product(), false);

    expect(screen.queryByRole("button", { name: "Disable" })).toBeNull();

    expect(classes(row())).toContain("max-md:flex-wrap");

    expect(row().children).toHaveLength(2);
  });
});
