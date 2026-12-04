import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { chaveDoFunil } from "@/hooks/pipelines/useAgentMapping";

import { useEtapasDeGatilho } from "./useEtapasDeGatilho";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn() },
}));

function wrapperFor(qc: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

describe("trigger stages hook", () => {
  it("does not break when a pipeline response lacks the expected envelope", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (path === "/api/v1/pipelines") {
        return { data: [{ id: "p1", name: "Funil 1" }] } as never;
      }
      return {} as never;
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useEtapasDeGatilho(), { wrapper: wrapperFor(qc) });

    await waitFor(() => expect(result.current.carregando).toBe(false));
    expect(result.current.etapas).toEqual([]);
  });

  it("a failed query returns falhou=true, not 'loading' or 'no stages'", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (path === "/api/v1/pipelines") throw new Error("500");
      return {} as never;
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useEtapasDeGatilho(), { wrapper: wrapperFor(qc) });

    await waitFor(() => expect(result.current.falhou).toBe(true));
    expect(result.current.carregando).toBe(false);
    expect(result.current.etapas).toEqual([]);
  });

  it("one failing pipeline among several also sets falhou", async () => {
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (path === "/api/v1/pipelines") {
        return { data: [{ id: "p1", name: "Funil 1" }] } as never;
      }
      throw new Error("500");
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useEtapasDeGatilho(), { wrapper: wrapperFor(qc) });

    await waitFor(() => expect(result.current.falhou).toBe(true));
    expect(result.current.carregando).toBe(false);
  });

  it("reads the SAME cache slot as useAgentMapping — otherwise one screen contaminates another", async () => {
    const pipelineId = "p1";
    vi.mocked(apiClient.get).mockImplementation(async (path: string) => {
      if (path === "/api/v1/pipelines") {
        return { data: [{ id: pipelineId, name: "Funil 1" }] } as never;
      }
      throw new Error("não deveria refazer o fetch — o cache já tem o dado desta chave");
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(chaveDoFunil(pipelineId), {
      etapas: [{ id: "e1", name: "New contact", is_won: false, is_lost: false }],
      mapeamento: { new: "e1", contacted: null, qualifying: null, qualified: null, negotiating: null, won: null, lost: null },
    });

    const { result } = renderHook(() => useEtapasDeGatilho(), { wrapper: wrapperFor(qc) });

    await waitFor(() => expect(result.current.carregando).toBe(false));
    expect(result.current.etapas).toEqual([
      { stageId: "e1", stageName: "New contact", pipelineId, pipelineName: "Funil 1", isPerda: false, settingsDoFunil: null },
    ]);
  });
});
