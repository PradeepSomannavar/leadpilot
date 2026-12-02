import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const write = vi.fn();

vi.mock("@/hooks/ai/useGuardrailLayers", () => ({
  useGuardrailLayers: () => ({
    data: {
      camadas: [
        { layer: "promessa_semantica", escolha: false, padraoDoAmbiente: false, efetivo: false },
        { layer: "jailbreak", escolha: false, padraoDoAmbiente: false, efetivo: false },
      ],
      podeEditar: true,
    },
  }),
  useSetGuardrailLayer: () => ({ mutate: write, isPending: false }),
}));

import { PainelDeSeguranca } from "@/app/app/ai/agents/[id]/_components/PainelDeSeguranca";
import { CONFERENCIA_DE_ENTRADA, CONFERENCIAS_DE_SAIDA } from "@/lib/ai/guardrails/lista-de-conferencia";

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PainelDeSeguranca />
    </QueryClientProvider>,
  );
}


const WITH_CHOICE = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].filter(
  (c) => c.camada !== null,
);

describe("the security switch writes the layer, not the screen name", () => {
  it("the instrument is alive: there is conference with choice, and name ≠ layer", () => {


    expect(WITH_CHOICE.length).toBeGreaterThanOrEqual(2);
    expect(WITH_CHOICE.some((c) => c.nome !== c.camada)).toBe(true);
  });

  it.each(WITH_CHOICE)("«$label» sends layer=$layer", (c) => {
    write.mockClear();
    build();

    fireEvent.click(screen.getByTestId(`conferencia-${c.nome}-liga`));

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ layer: c.camada, enabled: true });

    expect(write).not.toHaveBeenCalledWith(expect.objectContaining({ layer: c.nome }));
  });
});
