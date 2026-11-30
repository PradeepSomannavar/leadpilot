import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { sourcesMock, mutateMock, pendingMock } = vi.hoisted(() => ({
  sourcesMock: vi.fn(),
  mutateMock: vi.fn(),
  pendingMock: { value: false },
}));

vi.mock("@/hooks/ai/useKnowledgeSources", () => ({
  useKnowledgeSources: sourcesMock,
  useReindexSource: () => ({ mutate: mutateMock, isPending: pendingMock.value }),
}));

import { EstadoDoCatalogo } from "./EstadoDoCatalogo";

const SOURCE = {
  id: "33333333-3333-4333-8333-333333333333",
  agent_id: null,
  organization_id: "11111111-1111-4111-8111-111111111111",
  source_type: "catalogo",
  name: "Product catalog",
  status: "ready",
  last_index_status: "success",
  last_index_error: null,
  last_indexed_at: "2026-11-09T14:30:00.000Z",
  chunks_count: 42,
  is_active: true,
  source_metadata: {},
  active_kb_version_id: null,
  created_at: "2026-10-20T10:00:00.000Z",
  updated_at: "2026-11-09T14:30:00.000Z",
};

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  pendingMock.value = false;
});

describe("catalog status on the Nuvemshop screen", () => {
  it("with a prepared source, shows the chunks and when it was prepared", () => {
    sourcesMock.mockReturnValue({ data: [SOURCE], isError: false, isLoading: false });

    renderWithQuery(<EstadoDoCatalogo podePreparar />);

    expect(screen.getByTestId("catalogo-nuvemshop")).toBeTruthy();
    expect(screen.getByText("42")).toBeTruthy();
    expect(screen.getByText(/2026/)).toBeTruthy();
    expect(screen.getByText("Prepared on")).toBeTruthy();
  });

  it("with a failing source, shows the error recorded by the index", () => {
    sourcesMock.mockReturnValue({
      data: [
        {
          ...SOURCE,
          last_index_status: "failed",
          last_index_error: "Limite de embeddings da organização atingido.",
          chunks_count: 0,
        },
      ],
      isError: false,
      isLoading: false,
    });

    renderWithQuery(<EstadoDoCatalogo podePreparar />);

    expect(screen.getByText("Limite de embeddings da organização atingido.")).toBeTruthy();
  });

  it("without a source, the empty state is honest and does not claim the integration broke", () => {
    sourcesMock.mockReturnValue({ data: [], isError: false, isLoading: false });

    renderWithQuery(<EstadoDoCatalogo podePreparar />);

    const empty = screen.getByTestId("catalogo-vazio");
    expect(empty.textContent).toContain("The catalog hasn't been prepared yet.");
    // What must NOT be written: the incorrect conclusion reported in the issue.
    expect(empty.textContent?.toLowerCase()).not.toMatch(/quebrad|falh|erro/);
  });

  it("if reading the status fails, says it could not read it, not that the integration is down", () => {
    sourcesMock.mockReturnValue({ data: undefined, isError: true, isLoading: false });

    renderWithQuery(<EstadoDoCatalogo podePreparar />);

    const error = screen.getByTestId("catalogo-erro-leitura");
    expect(error.textContent).toContain("I couldn't read the catalog status right now.");
    expect(error.textContent?.toLowerCase()).not.toMatch(/quebrad/);
  });

  it("'Preparar de novo' reindexes the source shown on screen", () => {
    sourcesMock.mockReturnValue({ data: [SOURCE], isError: false, isLoading: false });

    renderWithQuery(<EstadoDoCatalogo podePreparar />);

    fireEvent.click(screen.getByTestId("catalogo-preparar-de-novo"));
    expect(mutateMock).toHaveBeenCalledWith(SOURCE.id);
  });

  it("positive control: users who cannot prepare see the status without a button they cannot use", () => {
    sourcesMock.mockReturnValue({ data: [SOURCE], isError: false, isLoading: false });

    renderWithQuery(<EstadoDoCatalogo podePreparar={false} />);

    expect(screen.getByText("42")).toBeTruthy();
    expect(screen.queryByTestId("catalogo-preparar-de-novo")).toBeNull();
  });
});
