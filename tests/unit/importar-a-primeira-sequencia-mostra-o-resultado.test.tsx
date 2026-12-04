import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FollowupFlowPointerRow } from "@/hooks/followup/useFollowupFlows";

const h = vi.hoisted(() => ({
  lista: [] as unknown[],
  importar: vi.fn(),
  mutacao: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/followup/useFollowupFlows", () => ({
  useFollowupFlows: () => ({ data: h.lista }),
  useImportFollowupFlow: () => ({ mutate: h.importar, isPending: false }),
  useCreateFollowupFlow: h.mutacao,
  useDuplicateFollowupFlow: h.mutacao,
  useExportFollowupFlow: h.mutacao,
}));
vi.mock("@/hooks/followup/useFollowupFlow", () => ({ useDeleteFollowupFlow: h.mutacao, useRenameFollowupFlow: h.mutacao }));
vi.mock("@/hooks/followup/useInstalarModelo", () => ({ useInstalarModelo: h.mutacao }));
vi.mock("@/hooks/followup/useEtapasDeGatilho", () => ({ useEtapasDeGatilho: () => ({ etapas: [], carregando: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }));

import { FlowsList } from "@/app/app/ai/followups/_components/FlowsList";

const FLOW: FollowupFlowPointerRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Relance devis",
  status: "draft",
  active_version_id: null,
  handoff_policy: "pause",
  updated_at: "2026-10-19T12:00:00Z",
} as FollowupFlowPointerRow;

function screenLocal() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <FlowsList initialData={[]} canWrite />
    </QueryClientProvider>
  );
}

describe("the first imported sequence", () => {
  beforeEach(() => {
    h.lista = [];
    h.importar.mockReset();
    h.importar.mockImplementation((vars: unknown, opts?: { onSuccess?: (d: unknown) => void }) =>
      opts?.onSuccess?.({
        flow: FLOW,
        pendencias: [{ codigo: "gatilho_trocado_para_manual", bloqueia: true, referencia: "Devis envoyé · Pipeline Ventes" }],
      }),
    );
  });

  it("the result and the link remain on the screen when the list is no longer empty", async () => {
    const user = userEvent.setup({ delay: null });
    const { rerender } = render(screenLocal());
    await user.click(screen.getByRole("button", { name: "Import flow" }));
    fireEvent.change(screen.getByLabelText("Or paste the file contents"), { target: { value: '{"format":"followup_flow"}' } });
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.getByRole("link", { name: "Open the flow" })).toBeTruthy();


    h.lista = [FLOW];
    rerender(screenLocal());

    expect(screen.getByRole("link", { name: "Open the flow" })).toBeTruthy();
    expect(screen.getByText(/was reset to Manual/)).toBeTruthy();
  });
});
