import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn(), patch: vi.fn() } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ProductsClient } from "@/app/app/products/_client";

const TEXTS = { titulo: "Products", subtitulo: "", vazio: "", vazioDica: "" };

function screenLocal(searchInitial: string) {
  return (
    <ProductsClient
      inicial={[]}
      total={0}
      pagina={1}
      porPagina={50}
      buscaInicial={searchInitial}
      urlsDasFotos={{}}
      podeEditar={false}
      textos={TEXTS}
    />
  );
}

const box = () => screen.getByTestId("busca-produto") as HTMLInputElement;

beforeEach(() => {
  vi.useFakeTimers();
  replace.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("the search box and URL", () => {
  it("Back (the URL changes on the outside): the box follows and nothing is resent", () => {
    const { rerender } = render(screenLocal("g17"));
    rerender(screenLocal("pistola"));
    expect(box().value).toBe("pistola");
    act(() => vi.advanceTimersByTime(1000));
    expect(replace).not.toHaveBeenCalled();
  });

  it("the URL that the box itself requested does not take away the space that the person typed", () => {
    const { rerender } = render(screenLocal(""));
    fireEvent.change(box(), { target: { value: "glock " } });
    act(() => vi.advanceTimersByTime(400));
    expect(replace).toHaveBeenCalledWith("?busca=glock", { scroll: false });
    rerender(screenLocal("glock"));
    expect(box().value).toBe("glock ");
  });
});
