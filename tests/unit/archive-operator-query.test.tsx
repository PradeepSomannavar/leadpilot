import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/types";
import type { ReactNode } from "react";

const h = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ apiClient: { post: h.post } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));


vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    className,
    ...rest
  }: { children: ReactNode; href: string; className?: string } & Record<string, unknown>) => (
    <a href={href} className={className} {...rest}>
      {children}
    </a>
  ),
}));

import { KnowledgeCollectionSearch } from "@/components/inbox/ArchiveSearch";

const EXCERPT = {
  chunk_id: "chunk-1",
  knowledge_source_id: "fonte-1",
  source_name: "Exchange policy",
  content: "Trocas em até 30 dias com a nota fiscal.",
  similarity: 0.87,
};

const ANSWER = {
  data: {
    trechos: [EXCERPT],
    melhorSimilaridade: 0.87,
    motivo: null,
    acervo: { fontes: 3, limiar: 0.4 },
  },
};

const EMPTY = {
  data: {
    trechos: [],
    melhorSimilaridade: null,
    motivo: "The knowledge base doesn't have that information.",
    acervo: { fontes: 3, limiar: 0.4 },
  },
};

function perguntar(): void {
  fireEvent.change(screen.getByTestId("acervo-pergunta"), {
    target: { value: "posso trocar depois de 20 dias?" },
  });
  fireEvent.click(screen.getByTestId("acervo-buscar"));
}

afterEach(() => {
  h.post.mockReset();
});

describe("consultation of the collection by the operator", () => {
  it("asks for the route that already exists and returns the section with the source", async () => {
    h.post.mockResolvedValue(ANSWER);

    render(<KnowledgeCollectionSearch podeAbrirFonte />);
    perguntar();

    await waitFor(() => expect(screen.getByTestId("acervo-trechos")).toBeInTheDocument());
    expect(screen.getByText(EXCERPT.content)).toBeInTheDocument();
    expect(screen.getByText(EXCERPT.source_name)).toBeInTheDocument();
    expect(h.post).toHaveBeenCalledWith("/api/v1/ai/knowledge/busca", {
      pergunta: "posso trocar depois de 20 dias?",
    });
  });

  it("whoever can open the library reaches the material through the section", async () => {
    h.post.mockResolvedValue(ANSWER);

    render(<KnowledgeCollectionSearch podeAbrirFonte />);
    perguntar();

    const link = await screen.findByTestId("acervo-fonte-link");
    expect(link).toHaveAttribute("href", "/app/ai/knowledge/sources/fonte-1");
  });

  it("those who only consult see the name of the source and NOT a link that gives 403", async () => {
    h.post.mockResolvedValue(ANSWER);

    render(<KnowledgeCollectionSearch />);
    perguntar();

    await screen.findByTestId("acervo-trechos");
    expect(screen.getByTestId("acervo-fonte")).toHaveTextContent(EXCERPT.source_name);
    expect(screen.queryByTestId("acervo-fonte-link")).toBeNull();
  });

  it("empty says that the base does not have it — it does not say that there was an error", async () => {
    h.post.mockResolvedValue(EMPTY);

    render(<KnowledgeCollectionSearch podeAbrirFonte />);
    perguntar();

    expect(await screen.findByTestId("acervo-motivo")).toHaveTextContent(
      "The knowledge base doesn't have that information.",
    );
    expect(screen.queryByTestId("acervo-erro")).toBeNull();
  });

  it("reading error shows the reason the route gave, not a generic", async () => {
    h.post.mockRejectedValue(
      new ApiError(500, "internal_error", undefined, "req-1", "Could not read the library."),
    );

    render(<KnowledgeCollectionSearch podeAbrirFonte />);
    perguntar();

    const error = await screen.findByTestId("acervo-erro");
    expect(error).toHaveTextContent("Could not read the library.");

    expect(screen.queryByTestId("acervo-motivo")).toBeNull();
  });

  it("envelope without phrase (just the code) does not leak raw code to the screen", async () => {
    h.post.mockRejectedValue(new ApiError(503, "unavailable", undefined, "req-2"));

    render(<KnowledgeCollectionSearch podeAbrirFonte />);
    perguntar();

    const error = await screen.findByTestId("acervo-erro");
    expect(error).toHaveTextContent("I couldn't query the library.");
    expect(error).not.toHaveTextContent("unavailable");
  });

  it("response without envelope (proxy, error HTML) does not show raw body or status", async () => {


    h.post.mockRejectedValue(
      new ApiError(502, "internal_error", undefined, "req-3", "HTTP 502", true),
    );

    render(<KnowledgeCollectionSearch podeAbrirFonte />);
    perguntar();

    const error = await screen.findByTestId("acervo-erro");
    expect(error).toHaveTextContent("I couldn't query the library.");
    expect(error).not.toHaveTextContent("HTTP 502");
  });
});
