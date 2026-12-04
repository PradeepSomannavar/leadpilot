import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LinhaDeVocabulario } from "@/lib/schemas/tags";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PainelDeTags } from "@/app/app/settings/tags/_painel";

const VIP: LinhaDeVocabulario = {
  tag: "vip",
  uso_em_contatos: 3,
  uso_em_leads: 2,
  uso_em_conversas: 1,
  em_regras: 2,
  cor: null,
  descricao: null,
  no_vocabulario: true,
};
const WORK: LinhaDeVocabulario = { ...VIP, tag: "obra", cor: "#0091ff", em_regras: 0 };

function build() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PainelDeTags tags={[VIP, WORK]} idioma="en" />
    </QueryClientProvider>,
  );
}


function bodySent(): Record<string, unknown> {
  const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
  const [, init] = fetchMock.mock.calls.at(-1) as [string, { body: string }];
  return JSON.parse(init.body) as Record<string, unknown>;
}

const pintado = (el: HTMLElement) => (el.getAttribute("style") ?? "").replace(/\s/g, "");

beforeEach(() => {
  toast.success.mockReset();
  toast.error.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ data: { alterou: true } }), { status: 200 })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Tag panel — color (issue #1271)", () => {
  it("⭐ choosing a tone sends `definir_cor` with the color, without destination", async () => {
    build();


    fireEvent.click(screen.getAllByRole("button", { name: "Color" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Amber" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Tag color updated."));
    expect(bodySent()).toEqual({
      acao: "definir_cor",
      tag: "vip",
      destino: null,
      cor: "#ffb224",
    });
  });

  it("'No color' sends `cor: null` — clearing is a request, not a forgotten field", async () => {
    build();



    fireEvent.click(screen.getAllByRole("button", { name: "Color" })[1]!);
    expect(screen.getByRole("button", { name: "Blue" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "No color" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Tag color updated."));
    expect(bodySent()).toEqual({ acao: "definir_cor", tag: "obra", destino: null, cor: null });
  });

  it("the list shows the color that came from the SERVER and the preview shows the chosen tone", async () => {
    build();



    const chipOfList = screen.getAllByText("obra")[0]!;
    expect(pintado(chipOfList)).toContain("background-color");

    fireEvent.click(screen.getAllByRole("button", { name: "Color" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Purple" }));



    const preview = screen.getAllByText("vip").at(-1)!;
    await waitFor(() => expect(pintado(preview)).toContain("background-color"));
  });

  it("the server's refusal comes out as an error in Portuguese, and does not close the dialog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { code: "validation_failed" } }), { status: 422 })),
    );
    build();

    fireEvent.click(screen.getAllByRole("button", { name: "Color" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Amber" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Check the tag, the new name, and the color."),
    );
    expect(toast.success).not.toHaveBeenCalled();

    expect(screen.getByRole("button", { name: "Confirm" })).toBeTruthy();
  });
});
