import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const gravar = vi.fn();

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
  useSetGuardrailLayer: () => ({ mutate: gravar, isPending: false }),
}));

import { PainelDeSeguranca } from "@/app/app/ai/agents/[id]/_components/PainelDeSeguranca";
import { CONFERENCIA_DE_ENTRADA, CONFERENCIAS_DE_SAIDA } from "@/lib/ai/guardrails/lista-de-conferencia";

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PainelDeSeguranca />
    </QueryClientProvider>,
  );
}

/** As conferências que TÊM interruptor — as outras não se desligam. */
const COM_ESCOLHA = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].filter(
  (c) => c.camada !== null,
);

describe("o interruptor de segurança grava a camada, não o nome de tela", () => {
  it("o instrumento está vivo: existe conferência com escolha, e nome ≠ camada", () => {
    // Controle positivo. Se a lista ficasse vazia (refactor, renomeação), o
    // `it.each` abaixo passaria por vacuidade — zero caso é zero reprovação.
    expect(COM_ESCOLHA.length).toBeGreaterThanOrEqual(2);
    expect(COM_ESCOLHA.some((c) => c.nome !== c.camada)).toBe(true);
  });

  it.each(COM_ESCOLHA)("«$rotulo» manda layer=$camada", (c) => {
    gravar.mockClear();
    montar();

    fireEvent.click(screen.getByTestId(`conferencia-${c.nome}-liga`));

    expect(gravar).toHaveBeenCalledTimes(1);
    expect(gravar).toHaveBeenCalledWith({ layer: c.camada, enabled: true });
    // O nome de tela NÃO pode chegar à rota: é o valor que ela recusa com 422.
    expect(gravar).not.toHaveBeenCalledWith(expect.objectContaining({ layer: c.nome }));
  });
});
