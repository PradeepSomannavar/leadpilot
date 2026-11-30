import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  post: vi.fn(),
  sucesso: vi.fn(),
  aviso: vi.fn(),
  erro: vi.fn(),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));
vi.mock("sonner", () => ({ toast: { success: h.sucesso, warning: h.aviso, error: h.erro } }));

import { ApiError } from "@/lib/api/types";
import { ExportarRespostasButton, ImportarRespostasDialog } from "./BlueprintDeRespostas";

function comQuery(no: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return <QueryClientProvider client={qc}>{no}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});

describe("Export", () => {
  it("downloads the file and reports how many media items were excluded", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", {
        status: 200,
        headers: {
          "Content-Disposition": 'attachment; filename="respostas-rapidas-2026-11-07.json"',
          "X-Blueprint-Midias-Nao-Exportadas": "3",
        },
      }),
    );
    render(comQuery(<ExportarRespostasButton />));

    fireEvent.click(screen.getByTestId("exportar-respostas"));

    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Quick replies exported."));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(h.aviso).toHaveBeenCalledWith(
      "Media left out, because the file carries only the text: 3.",
    );
  });

  it("server rejection becomes its sentence without downloading anything", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "state_conflict",
            message: "There are no shared quick replies to export.",
          },
        }),
        { status: 409 },
      ),
    );
    render(comQuery(<ExportarRespostasButton />));

    fireEvent.click(screen.getByTestId("exportar-respostas"));

    await waitFor(() =>
      expect(h.erro).toHaveBeenCalledWith("There are no shared quick replies to export."),
    );
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

describe("Import", () => {
  async function escolherEImportar(conteudo: string) {
    render(comQuery(<ImportarRespostasDialog />));
    fireEvent.click(screen.getByTestId("importar-respostas"));
    const entrada = await screen.findByLabelText("Quick replies file (.json)");
    const arquivo = new File([conteudo], "r.json", { type: "application/json" });
    fireEvent.change(entrada, { target: { files: [arquivo] } });
    const botao = screen.getAllByRole("button", { name: "Import" }).at(-1)!;
    await waitFor(() => expect(botao).not.toBeDisabled());
    fireEvent.click(botao);
  }

  it("shows how many were imported and how many audio-only items were excluded", async () => {
    h.post.mockResolvedValue({ data: { importadas: 4, midias_importadas: 0, sem_texto: 1 } });

    await escolherEImportar('{"formato":"respostas-rapidas.blueprint"}');

    expect(await screen.findByText("Replies imported as shared: 4.")).toBeTruthy();
    expect(
      screen.getByText(
        "Audio-only replies left out, because the file doesn't carry the media: 1.",
      ),
    ).toBeTruthy();
    expect(h.post).toHaveBeenCalledWith("/api/v1/message-templates/importar", {
      formato: "respostas-rapidas.blueprint",
    });
  });

  it("the server's 409 appears as a sentence in the dialog", async () => {
    const frase = "Esta organização já tem respostas rápidas compartilhadas.";
    h.post.mockRejectedValue(new ApiError(409, "state_conflict", undefined, "r", frase));

    await escolherEImportar("{}");

    expect((await screen.findByRole("alert")).textContent).toBe(frase);
  });

  it("a non-JSON file is not uploaded", async () => {
    await escolherEImportar("isto não é json");

    expect((await screen.findByRole("alert")).textContent).toBe("The file isn't valid JSON.");
    expect(h.post).not.toHaveBeenCalled();
  });
});
