import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn(), patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ProdutosClient } from "@/app/app/products/_client";
import { apiClient } from "@/lib/api/client";
import {
  corpoDaEdicao,
  rascunhoDaEdicao,
  sincronizadoDeOrigem,
} from "@/lib/catalogo/edicao-do-produto";
import type { Produto } from "@/lib/schemas/produtos";
import { toast } from "sonner";

const TEXTS = { titulo: "Products", subtitulo: "", vazio: "vazio", vazioDica: "" };

function product(over: Partial<Produto> = {}): Produto {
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

function screenLocal(products: Produto[], canEdit = true, capacityEnabled = false) {
  return render(
    <ProdutosClient
      inicial={products}
      total={products.length}
      pagina={1}
      porPagina={products.length}
      buscaInicial=""
      urlsDasFotos={{}}
      podeEditar={canEdit}
      capacidadeLigada={capacityEnabled}
      textos={TEXTS}
    />,
  );
}

const withoutIdioma = (s: string) => s;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the PATCH body only takes what has changed", () => {
  it("new price comes in alone, the rest is left out", () => {
    const p = product();
    const draft = { ...rascunhoDaEdicao(p), preco: "299,90" };
    expect(corpoDaEdicao(draft, p, withoutIdioma)).toEqual({ corpo: { preco_cents: 29990 } });
  });

  it("text that cannot be read as price is refused before the server", () => {
    const p = product();
    const draft = { ...rascunhoDaEdicao(p), preco: "abc" };
    const { corpo: body, erro: error } = corpoDaEdicao(draft, p, withoutIdioma);
    expect(body).toEqual({});
    expect(error).toBe("Invalid price. Write it like this: 5,499.00");
  });

  it('nothing changed is empty body — route would return 422 "Nothing to change."', () => {
    const p = product({ descricao: 'Tela 6,1"', marca: "Apple", custo_cents: 10000 });
    expect(corpoDaEdicao(rascunhoDaEdicao(p), p, withoutIdioma)).toEqual({ corpo: {} });
  });

  it("clearing a field is a change (and becomes an empty string, it does not disappear from the comparison)", () => {
    const p = product({ categoria: "Mobile" });
    const draft = { ...rascunhoDaEdicao(p), categoria: "" };
    expect(corpoDaEdicao(draft, p, withoutIdioma)).toEqual({ corpo: { categoria: "" } });
  });
});

describe("the Capacity field follows the company key", () => {
  const p = product({ capacidade: "256GB" });

  it("off: neither the list nor the edit show the saved value", async () => {
    screenLocal([p]);
    expect(screen.queryByText(/256GB/)).toBeNull();
    fireEvent.click(screen.getByTestId("editar-IP15"));
    expect(screen.queryByTestId("edicao-capacidade")).toBeNull();
  });

  it("on: the list shows and the edit opens filled", async () => {
    screenLocal([p], true, true);
    expect(screen.getByText(/256GB/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("editar-IP15"));
    expect((screen.getByTestId("edicao-capacidade") as HTMLInputElement).value).toBe("256GB");
  });
});

describe("external origin is not edited here", () => {
  it("manual and spreadsheet are from CRM; cloudshop and unknown origin are from the integration", () => {
    expect(sincronizadoDeOrigem("manual")).toBe(false);
    expect(sincronizadoDeOrigem("planilha")).toBe(false);


    expect(sincronizadoDeOrigem("")).toBe(false);
    expect(sincronizadoDeOrigem("nuvemshop")).toBe(true);
    expect(sincronizadoDeOrigem("mercado_livre")).toBe(true);
  });
});

describe("AI presentation section follows company key", () => {
  const openEdit = () => fireEvent.click(screen.getByTestId("editar-IP15"));
  const screenWithKey = (presentationEnabled?: boolean) =>
    render(
      <ProdutosClient
        inicial={[product()]}
        total={1}
        pagina={1}
        porPagina={1}
        buscaInicial=""
        urlsDasFotos={{}}
        podeEditar
        textos={TEXTS}
        {...(presentationEnabled === undefined ? {} : { apresentacaoLigada: presentationEnabled })}
      />,
    );

  it("off by default: without the section", () => {
    screenWithKey();
    openEdit();
    expect(screen.queryByTestId("apresentacao-ia")).toBeNull();
  });

  it("on: the section appears", () => {
    screenWithKey(true);
    openEdit();
    expect(screen.getByTestId("apresentacao-ia")).toBeTruthy();
  });
});

describe("the Edit button", () => {
  it("opens filled with the line and only records the price that changed", async () => {
    const p = product();
    screenLocal([p]);

    fireEvent.click(screen.getByTestId("editar-IP15"));
    expect((screen.getByTestId("edicao-preco") as HTMLInputElement).value).toBe("249,90");

    fireEvent.change(screen.getByTestId("edicao-preco"), { target: { value: "299,90" } });
    fireEvent.click(screen.getByTestId("salvar-edicao"));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(`/api/v1/products/${p.id}`, {
        preco_cents: 29990,
      }),
    );
    expect(apiClient.patch).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Product updated");
  });

  it("synchronized product opens read-only, with the origin warning", () => {
    screenLocal([product({ origem: "nuvemshop" })]);

    fireEvent.click(screen.getByTestId("editar-IP15"));

    expect(screen.getByTestId("aviso-sincronizado").textContent).toContain("nuvemshop");
    expect((screen.getByTestId("edicao-preco") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("edicao-nome") as HTMLInputElement).disabled).toBe(true);

    expect(screen.queryByTestId("salvar-edicao")).toBeNull();
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("without any changes, it does not call the API", async () => {
    screenLocal([product()]);

    fireEvent.click(screen.getByTestId("editar-IP15"));
    fireEvent.click(screen.getByTestId("salvar-edicao"));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Nothing to change."));
    expect(apiClient.patch).not.toHaveBeenCalled();
  });

  it("550 products: the list renders all and the 501st edits", async () => {
    const catalog = Array.from({ length: 550 }, (_, i) =>
      product({
        id: `p${i + 1}`,
        codigo: `P${i + 1}`,
        nome: `Produto ${i + 1}`,
        preco_cents: 1000 * (i + 1),
      }),
    );
    const { container } = screenLocal(catalog);

    expect(container.querySelectorAll('[data-testid^="produto-"]').length).toBe(550);
    expect(screen.getByText("Produto 550")).toBeTruthy();

    fireEvent.click(screen.getByTestId("editar-P550"));
    fireEvent.change(screen.getByTestId("edicao-preco"), { target: { value: "10,00" } });
    fireEvent.click(screen.getByTestId("salvar-edicao"));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith("/api/v1/products/p550", { preco_cents: 1000 }),
    );
  });
});
