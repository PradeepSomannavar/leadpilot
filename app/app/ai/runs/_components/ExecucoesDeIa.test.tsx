import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExecucoesDeIa } from "./ExecucoesDeIa";

const replaceStateMock = vi.fn();
let fetching = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceStateMock }),
  usePathname: () => "/app/ai/runs",
  useSearchParams: () => new URLSearchParams(fetching),
}));

const JEV_ROW = {
  id: "r1",
  purpose: "sentiment_classify",
  pontoRotulo: "Measure the conversation's mood",
  provider: "typesafe",
  provedorRotulo: "Jev (TypeSafe AI)",
  model: "typesafe/jev-1.13.0",
  status: "ok",
  error_code: null,
  error_message: null,
  http_status: null,
  consequencia: null,
  oQueFazer: null,
  porQueEsteModelo: null,
  input_tokens: 40,
  output_tokens: 3,
  cost_cents: 0.000168,
  latency_ms: 361,
  created_at: "2026-09-23T12:00:00Z",
};

let requested: string[] = [];

beforeEach(() => {
  requested = [];
  replaceStateMock.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      requested.push(url);
      return new Response(
        JSON.stringify({
          data: { execucoes: [JEV_ROW], resumo: { total: 1, erros: 0, porCodigo: [] } },
        }),
        { status: 200 },
      );
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("ExecucoesDeIa — the Jev filter", () => {
  it("passes ?provider= from the URL to the route and names Jev in the row", async () => {
    fetching = "provider=typesafe";
    render(<ExecucoesDeIa />);
    await screen.findByTestId("execucao-r1");
    expect(requested).toEqual(["/api/v1/ai/runs?provider=typesafe"]);
    expect(screen.getByTestId("execucao-r1")).toHaveTextContent("Jev (TypeSafe AI) · typesafe/jev-1.13.0");
    expect(screen.getByTestId("filtro-jev")).toHaveAttribute("aria-pressed", "true");
    // A fraction of a cent must not become "US$ 0,00": 0,000168 cents = US$ 0,000002.
    expect(screen.getByTestId("execucao-r1")).not.toHaveTextContent(/US\$\s?0,00(?!0)/);
    expect(screen.getByTestId("execucao-r1")).toHaveTextContent(/US\$\s?0,000002/);
  });

  it("the failure filter adds to the Jev filter rather than replacing it", async () => {
    fetching = "provider=typesafe";
    render(<ExecucoesDeIa />);
    fireEvent.click(await screen.findByTestId("filtro-erros"));
    await waitFor(() => expect(requested).toContain("/api/v1/ai/runs?status=erro&provider=typesafe"));
  });

  it("'Jev only' adds the filter to the URL and removes it on the next click", async () => {
    fetching = "";
    const { unmount } = render(<ExecucoesDeIa />);
    fireEvent.click(await screen.findByTestId("filtro-jev"));
    expect(replaceStateMock).toHaveBeenCalledWith("/app/ai/runs?provider=typesafe");
    expect(requested).toEqual(["/api/v1/ai/runs"]);
    unmount();

    fetching = "provider=typesafe";
    render(<ExecucoesDeIa />);
    fireEvent.click(await screen.findByTestId("filtro-jev"));
    expect(replaceStateMock).toHaveBeenLastCalledWith("/app/ai/runs");
  });

  it("hides the button when there are no Jev runs and no filter", async () => {
    fetching = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              execucoes: [{ ...JEV_ROW, provider: "anthropic", provedorRotulo: "Anthropic (Claude)" }],
              resumo: { total: 1, erros: 0, porCodigo: [] },
            },
          }),
          { status: 200 },
        ),
      ),
    );
    render(<ExecucoesDeIa />);
    await screen.findByTestId("execucao-r1");
    expect(screen.queryByTestId("filtro-jev")).toBeNull();
  });
});
