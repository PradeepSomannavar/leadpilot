import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import * as hook from "@/hooks/followup/useEtapasDeGatilho";

import { EtapasDoFluxoProvider, useEtapasDoFluxo } from "./EtapasDoFluxo";

vi.mock("@/hooks/followup/useEtapasDeGatilho", async (original) => {
  const real = await original<typeof hook>();
  return { ...real, useEtapasDeGatilho: vi.fn() };
});

const ID = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const PAID = { stageId: ID, stageName: "Pago", pipelineId: "p1", pipelineName: "Sales", isPerda: false, settingsDoFunil: null };

function resolver(state: hook.EtapasDeGatilho): (id: string) => string | null {
  vi.mocked(hook.useEtapasDeGatilho).mockReturnValue(state);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EtapasDoFluxoProvider>{children}</EtapasDoFluxoProvider>
  );
  const { result } = renderHook(() => useEtapasDoFluxo(), { wrapper });
  return (id: string) => result.current.nomes.etapa?.(id) ?? null;
}

describe("EtapasDoFluxoProvider — resolver distinguishes 'unknown' from 'nonexistent'", () => {
  it("shows a known stage as 'Stage · Pipeline'", () => {
    const name = resolver({ etapas: [PAID], carregando: false, falhou: false });
    expect(name(ID)).toBe("Pago · Sales");
  });

  it("returns an ellipsis while loading — do not flag an item before the list arrives", () => {
    const name = resolver({ etapas: [], carregando: true, falhou: false });
    expect(name(ID)).toBe("…");
  });

  it("also returns an ellipsis on read FAILURE — empty due to failure is not the same as absent", () => {
    const name = resolver({ etapas: [], carregando: false, falhou: true });
    expect(name(ID)).toBe("…");
  });

  it("once the list is loaded, an ID outside it is null — this case MUST be flagged", () => {
    const name = resolver({ etapas: [PAID], carregando: false, falhou: false });
    expect(name("1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d")).toBeNull();
  });
});
