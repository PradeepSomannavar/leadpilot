// app/app/settings/tenant/proposals/modelos/_client.test.tsx
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ModelosDeProposta } from "./_client";
import { ApiError } from "@/lib/api/types";
import { showApiError } from "@/components/feedback/ApiErrorToast";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const excluir = vi.hoisted(() => vi.fn());
const consulta = vi.hoisted(() => ({ params: "" }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post, delete: excluir } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(consulta.params),
}));

const MODELOS = [
  { slug: "site_institucional", nome: "Site institucional", origem: "plataforma", secoes: 3, version: 1 },
  { slug: "ecommerce", nome: "E-commerce nosso", origem: "personalizado", secoes: 4, version: 2 },
];

describe("ModelosDeProposta", () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    excluir.mockReset();
    consulta.params = "";
    get.mockResolvedValue({ data: MODELOS });
    post.mockResolvedValue({ data: { slug: "ecommerce" } });
  });

  it("the list shows Da plataforma and Personalizar", async () => {
    render(<ModelosDeProposta />);
    await waitFor(() => expect(screen.getByText("Site institucional")).toBeInTheDocument());
    expect(screen.getByText(/Platform's/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Customize" })).toBeInTheDocument();
  });

  it("Personalizar calls POST with acao personalizar and base_slug", async () => {
    render(<ModelosDeProposta />);
    fireEvent.click(await screen.findByRole("button", { name: "Customize" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/settings/proposal-templates", {
        acao: "personalizar",
        base_slug: "site_institucional",
      }),
    );
  });

  it("Voltar ao modelo da plataforma with false confirmation does not call DELETE", async () => {
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      render(<ModelosDeProposta />);
      fireEvent.click(await screen.findByRole("button", { name: "Go back to the platform template" }));
      await waitFor(() => expect(screen.getByText("E-commerce nosso")).toBeInTheDocument());
      expect(excluir).not.toHaveBeenCalled();
    } finally {
      confirmar.mockRestore();
    }
  });

  it("a platform template has a Não usar button that calls POST ocultar", async () => {
    render(<ModelosDeProposta />);
    const botoes = await screen.findAllByRole("button", { name: "Don't use" });
    fireEvent.click(botoes[0]!);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/settings/proposal-templates", {
        acao: "ocultar",
        slug: "site_institucional",
      }),
    );
  });

  it("a hidden template shows Desligado and a Usar button that calls POST mostrar", async () => {
    get.mockResolvedValue({
      data: [{ slug: "ecommerce", nome: "E-commerce", origem: "plataforma", secoes: 3, version: 1, oculto: true }],
    });
    render(<ModelosDeProposta />);
    await waitFor(() =>
      expect(screen.getByText("Off — doesn't appear for the AI or in the selector")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/api/v1/settings/proposal-templates", {
        acao: "mostrar",
        slug: "ecommerce",
      }),
    );
  });

  it("a company template has no Não usar button", async () => {
    get.mockResolvedValue({
      data: [{ slug: "empresa_locacao", nome: "Locação", origem: "empresa", secoes: 1, version: 1 }],
    });
    render(<ModelosDeProposta />);
    await waitFor(() => expect(screen.getByText("Locação")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Don't use" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use" })).toBeNull();
  });

  it("importing with a non-JSON response warns that reading took too long", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: () => Promise.reject(new Error("Unexpected token")) }),
    );
    try {
      render(<ModelosDeProposta />);
      await screen.findByText("Site institucional");
      const campo = screen.getByLabelText("Proposal file");
      fireEvent.change(campo, {
        target: { files: [new File(["x"], "proposta.pdf", { type: "application/pdf" })] },
      });
      const aviso = await screen.findByRole("alert");
      expect(aviso).toHaveTextContent(
        "Reading took too long and was interrupted. Try again; if it happens again, send a smaller file.",
      );
      // O botão tem que voltar a ficar clicável: preso em "ocupado", a segunda
      // tentativa da pessoa não existe.
      await waitFor(() => expect(campo).toBeEnabled());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("with ?salvo= in the URL, shows the saved-template banner and Fechar hides it", async () => {
    consulta.params = "salvo=Portal";
    render(<ModelosDeProposta />);
    const faixa = await screen.findByRole("status");
    expect(faixa).toHaveTextContent("Template «Portal» saved.");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByText("Template «Portal» saved.")).toBeNull());
  });

  it("with proposals disabled (404 not_found), shows a dedicated state with the path instead of staying at Carregando…", async () => {
    get.mockRejectedValue(new ApiError(404, "not_found", undefined, "req-1889", "Not found."));
    render(<ModelosDeProposta />);

    expect(await screen.findByText(/Proposals are turned off for this organization\./i)).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByRole("link", { name: /Go to Settings › Proposals/ })).toBeInTheDocument();
  });

  it("an error other than not_found still shows the error through showApiError, not the disabled state", async () => {
    get.mockRejectedValue(new ApiError(500, "internal_error", undefined, "req-1889", "Unexpected error."));
    render(<ModelosDeProposta />);

    await waitFor(() => expect(showApiError).toHaveBeenCalled());
    expect(screen.queryByText(/propostas estão desligadas/i)).toBeNull();
  });
});
