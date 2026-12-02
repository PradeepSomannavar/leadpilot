import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { BoardData } from "@/lib/kanban/types";

const capturado = vi.hoisted(() => ({
  dossies: [] as Array<{ leadId: string; stageName: string; pipelineId: string }>,
}));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/kanban/StageColumn", () => ({ StageColumn: () => null }));
vi.mock("@/components/kanban/LeadDossier", () => ({
  LeadDossier: (p: { lead: { id: string }; stageName: string; pipelineId: string }) => {
    capturado.dossies.push({ leadId: p.lead.id, stageName: p.stageName, pipelineId: p.pipelineId });
    return <div data-testid="dossie-aberto">{`${p.lead.id}@${p.stageName}`}</div>;
  },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: () => ({ data: [] }) }));
vi.mock("@/hooks/leads/useAtRiskLeads", () => ({ useAtRiskLeads: () => ({ data: null }) }));
vi.mock("@/hooks/leads/useReactivations", () => ({ useReactivations: () => ({ data: [] }) }));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "SUBSCRIBED", ultimaEntrega: null }),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({ useRefetchDeSeguranca: () => undefined }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(() => new Promise<never>(() => {})), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { KanbanBoard } from "@/components/kanban/KanbanBoard";

const PIPELINE = "p-1";


const board = {
  pipeline: { id: PIPELINE, name: "Source", settings: null },
  stages: [
    { id: "s-1", name: "New", position: 0, is_won: false, is_lost: false, is_archived: false },
    { id: "s-2", name: "Contact", position: 1, is_won: false, is_lost: false, is_archived: false },
  ],
  leads: [
    { id: "l-0", title: "Primeiro", stage_id: "s-1", position_in_stage: 1000 },
    { id: "l-1", title: "Segundo", stage_id: "s-2", position_in_stage: 1000 },
  ],
} as unknown as BoardData;

function build(leadInitial: string | null) {
  capturado.dossies = [];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <KanbanBoard
        pipelineId={PIPELINE}
        pipeline={board.pipeline}
        stages={board.stages}
        leads={board.leads}
        leadInicial={leadInitial}
      />
    </QueryClientProvider>,
  );
}

describe("funnel chart — `?lead=` opens the right deal (#3004)", () => {
  it("opens the dossier of the mentioned business, at the stage in which it is", () => {
    build("l-1");

    expect(screen.getByTestId("dossie-aberto")).toHaveTextContent("l-1@Contact");
    expect(capturado.dossies).toEqual([
      { leadId: "l-1", stageName: "Contact", pipelineId: PIPELINE },
    ]);
  });

  it("without `?lead=` the table opens without any dossier", () => {
    build(null);
    expect(screen.queryByTestId("dossie-aberto")).toBeNull();
    expect(capturado.dossies).toEqual([]);
  });

  it("a `?lead=` from another funnel does not open the wrong dossier or invent a card", () => {


    build("l-de-outro-funil");
    expect(screen.queryByTestId("dossie-aberto")).toBeNull();
  });
});
