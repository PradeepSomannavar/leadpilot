// app/app/settings/tenant/proposals/modelos/[slug]/_client.test.tsx
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CHAVE_DO_MODELO_IMPORTADO } from "../_client";
import { EditorDeModelo } from "./_client";

const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { get, post, patch } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));

const MODELO_EMPRESA = {
  nome: "E-commerce nosso",
  descricao: null,
  sections: [
    { id: "summary", title: "Summary", body: "Texto um.", required: true, conditional: false },
    { id: "terms", title: "Termos", body: "Texto dois.", required: true, conditional: false },
  ],
  sectionOrder: ["summary", "terms"],
  origem: "empresa",
};

describe("EditorDeModelo", () => {
  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    patch.mockReset();
    push.mockReset();
    replace.mockReset();
    window.sessionStorage.clear();
    get.mockResolvedValue({ data: MODELO_EMPRESA });
    patch.mockResolvedValue({ data: { slug: "ecommerce", version: 3 } });
    post.mockResolvedValue({ data: { slug: "empresa_portal" } });
  });

  it("a platform template opens read-only (no Salvar modelo button)", async () => {
    get.mockResolvedValue({
      data: { ...MODELO_EMPRESA, origem: "plataforma", nome: "E-commerce" },
    });
    render(<EditorDeModelo slug="ecommerce" />);
    await waitFor(() => expect(screen.getByDisplayValue("E-commerce")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Save template" })).not.toBeInTheDocument();
  });

  it("editing the title and saving calls PATCH with section_order in screen order", async () => {
    render(<EditorDeModelo slug="ecommerce" />);
    const titulo = await screen.findByDisplayValue("Summary");
    fireEvent.change(titulo, { target: { value: "Resumo novo" } });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/api/v1/settings/proposal-templates/ecommerce",
        expect.objectContaining({ section_order: ["summary", "terms"] }),
      ),
    );
    const corpo = patch.mock.calls[0]![1] as { sections: Array<{ title: string }> };
    expect(corpo.sections[0]?.title).toBe("Resumo novo");
  });

  it("↓ changes the submitted order", async () => {
    render(<EditorDeModelo slug="ecommerce" />);
    await screen.findByDisplayValue("Summary");
    fireEvent.click(screen.getAllByRole("button", { name: "Move section down" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        "/api/v1/settings/proposal-templates/ecommerce",
        expect.objectContaining({ section_order: ["terms", "summary"] }),
      ),
    );
  });

  it("with a new slug and populated sessionStorage, saving calls POST acao novo", async () => {
    window.sessionStorage.setItem(
      CHAVE_DO_MODELO_IMPORTADO,
      JSON.stringify({ nome: "Portal", sections: MODELO_EMPRESA.sections, sectionOrder: ["summary", "terms"] }),
    );
    render(<EditorDeModelo slug="novo" />);
    await screen.findByDisplayValue("Portal");
    expect(get).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/api/v1/settings/proposal-templates",
        expect.objectContaining({ acao: "novo", nome: "Portal" }),
      ),
    );
  });

  it("successful saving returns to the list with ?salvo=", async () => {
    render(<EditorDeModelo slug="ecommerce" />);
    await screen.findByDisplayValue("Summary");
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        "/app/settings/tenant/proposals/modelos?salvo=E-commerce%20nosso",
      ),
    );
  });

  it("a template containing only {{investment.total_formatted}} warns that it asks for almost nothing", async () => {
    get.mockResolvedValue({
      data: {
        ...MODELO_EMPRESA,
        sections: [
          { id: "investimento", title: "Investimento", body: "Total: {{investment.total_formatted}}.", required: true, conditional: false },
        ],
        sectionOrder: ["investimento"],
      },
    });
    render(<EditorDeModelo slug="ecommerce" />);
    const aviso = await screen.findByText(/This template barely asks the client anything:/);
    expect(aviso).toHaveTextContent(
      "This template barely asks the client anything: the AI won't know what to ask. Replace with {{campo}} whatever changes from one project to another.",
    );
    expect(screen.queryByText("This template will ask the client for:")).toBeNull();
  });

  it("{{scope.pages_list}} appears in the questions panel with a readable label", async () => {
    get.mockResolvedValue({
      data: {
        ...MODELO_EMPRESA,
        sections: [
          { id: "escopo", title: "Scope", body: "Páginas: {{scope.pages_list}}.", required: true, conditional: false },
          { id: "entrega", title: "Entrega", body: "Prazo de {{schedule.estimated_days}} dias úteis.", required: true, conditional: false },
        ],
        sectionOrder: ["escopo", "entrega"],
      },
    });
    render(<EditorDeModelo slug="ecommerce" />);
    const quadro = (await screen.findByText("This template will ask the client for:")).parentElement as HTMLElement;
    expect(quadro).toHaveTextContent("{{scope.pages_list}}");
    expect(quadro).toHaveTextContent("Page list");
  });
});
