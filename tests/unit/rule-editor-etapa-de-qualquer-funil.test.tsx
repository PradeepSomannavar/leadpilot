import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

const PIPELINES = [
  { id: "funil-1", name: "Sales pipeline", is_default: true, settings: null },
  { id: "funil-2", name: "Pós-venda", is_default: false, settings: null },
];
const STAGES: Record<string, Array<{ id: string; name: string; is_lost: boolean }>> = {
  "funil-1": [
    { id: "etapa-1", name: "New", is_lost: false },
    { id: "etapa-2", name: "Proposal", is_lost: false },
  ],
  "funil-2": [
    { id: "etapa-20", name: "New", is_lost: false },
    { id: "etapa-21", name: "Onboarding", is_lost: false },
  ],
};

const h = vi.hoisted(() => ({ criar: vi.fn(), atualizar: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async (url: string) => {
      if (url === "/api/v1/pipelines") return { data: PIPELINES };
      const pipeline = /\/api\/v1\/pipelines\/([^/]+)\/agent-mapping$/.exec(url)?.[1];
      if (pipeline) return { data: { etapas: STAGES[decodeURIComponent(pipeline)] ?? [], mapeamento: {} } };
      throw new Error(`GET inesperado: ${url}`);
    }),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
}));
vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useCreateAutomationRule: () => ({ isPending: false, mutateAsync: h.criar }),
  useUpdateAutomationRule: () => ({ isPending: false, mutateAsync: h.atualizar }),
}));
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: [] } }),
  usePipelines: () => ({ data: { data: PIPELINES } }),


  usePipelineStages: (pipelineId: string | null) => ({
    data: pipelineId
      ? { data: { stages: (STAGES[pipelineId] ?? []).map(({ id, name }) => ({ id, name })) } }
      : undefined,
  }),
}));

import { RuleEditor } from "@/app/app/webhooks/_components/RuleEditor";
import type { AutomationRuleRow } from "@/hooks/webhooks/useAutomationRules";

function ruleWithStage(stageId: string): AutomationRuleRow {
  return {
    id: "regra-1",
    organization_id: "org-1",
    name: "Entrou no onboarding",
    trigger_event: "lead.stage_changed",
    conditions: [{ field: "event.to_stage_id", op: "eq", value: stageId }],
    actions: [{ type: "add_tag", config: { tags: ["onboarding"] } }],
    trigger_config: {},
    is_active: true,
    last_run_at: null,
    run_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    last_change_actor_kind: null,
    last_change_at: null,
  };
}

function build(rule: AutomationRuleRow) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={customer}>
      <RuleEditor open onOpenChange={vi.fn()} rule={rule} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  h.criar.mockReset();
  h.atualizar.mockReset();
});

describe("'Target stage' condition with more than one funnel", () => {
  it("⭐ the rule that points to a stage in another funnel opens showing that stage", async () => {
    build(ruleWithStage("etapa-21"));

    const selector = screen.getByRole("combobox", { name: "Stage" });
    await waitFor(() =>
      expect(
        selector.textContent,
        "a etapa do segundo funil abriu em branco: a tela só conhece o funil padrão",
      ).toContain("Onboarding · Pós-venda"),
    );
  });

  it("⭐ choosing the stage of the second funnel records its ID, distinguishing homonymous stages", async () => {
    build(ruleWithStage("etapa-1"));

    const selector = screen.getByRole("combobox", { name: "Stage" });
    await waitFor(() => expect(selector).not.toBeDisabled());
    fireEvent.click(selector);

    fireEvent.click(await screen.findByRole("option", { name: "Novo · Pós-venda" }));

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(h.atualizar).toHaveBeenCalledTimes(1));
    const payload = h.atualizar.mock.calls[0]![0] as {
      conditions: Array<{ field: string; op: string; value: string }>;
    };
    expect(payload.conditions).toEqual([{ field: "event.to_stage_id", op: "eq", value: "etapa-20" }]);
  });
});
