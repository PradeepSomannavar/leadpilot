import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));
vi.mock("@/lib/tarefas/plano", () => ({
  aplicarPlanoDeTarefas: vi.fn(async () => ({ ok: true, ja_aplicado: false, tarefa_ids: ["t1"] })),
}));

import { aplicarPlanoDeTarefas, type PedidoDeAplicacao } from "@/lib/tarefas/plano";
import { apiClient } from "@/lib/api/client";
import { getAction } from "@/lib/automation/actions";
import type { ActionCtx } from "@/lib/automation/types";
import { ACTION_LABELS, type ActionType } from "@/app/app/webhooks/_components/labels";
import {
  ActionConfigForm,
  defaultActionConfig,
  type ActionItem,
} from "@/app/app/webhooks/_components/ActionConfigForm";

import "@/lib/automation/actions/apply-task-plan";

const PLAN = {
  id: "proposta-enviada",
  nome: "Sent proposal",
  descricao: null,
  passos: [
    {
      ordem: 1,
      titulo: "Ligar em 2 dias",
      descricao: null,
      vence_em_dias: 2,
      prioridade: "medium" as const,
      atribuir_a: "dono_do_lead" as const,
    },
  ],
};

afterEach(() => cleanup());

afterAll(() => {
  vi.restoreAllMocks();
});



beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

function build(action: ActionItem, onChange = vi.fn()) {
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={customer}>
      <ActionConfigForm action={action} onChange={onChange} />
    </QueryClientProvider>,
  );
  return { ...utils, onChange };
}

function ctx(): ActionCtx {
  return {
    admin: {} as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Rule",
    requestId: "evt-1",
    event: {
      id: "evt-1",
      organization_id: "org-1",
      event_type: "lead.stage_changed",
      entity_kind: "crm_lead",
      entity_id: "lead-1",
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: { lead: { id: "lead-1" } },
  } as ActionCtx;
}

describe("labels.ts names apply_task_plan", () => {
  it("is in ACTION_LABELS and ActionType, with its own phrase", () => {
    const types = Object.keys(ACTION_LABELS) as ActionType[];
    expect(types).toContain("apply_task_plan");
    expect(ACTION_LABELS.apply_task_plan).toMatch(/Task plan/i);
  });
});

describe("ActionConfigForm: the selector of registered plans", () => {
  beforeEach(() => {
    vi.mocked(apiClient.get).mockReset();
  });

  it("defaultActionConfig is born with an empty plano_id — the same way the schema requires", () => {
    expect(defaultActionConfig("apply_task_plan")).toEqual({
      type: "apply_task_plan",
      config: { plano_id: "" },
    });
  });

  it("renders the form and fetches the plans on the SAME route that the screen records", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { planos: [PLAN] } } as never);

    const { container } = build({ type: "apply_task_plan", config: { plano_id: "" } });

    expect(screen.getByText("Task plan")).toBeInTheDocument();
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith("/api/v1/settings/task-plans"),
    );
    expect(container.querySelector("button")).not.toBeNull();
  });

  it("choosing a plan delivers the plan_id to the rule", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { planos: [PLAN] } } as never);

    const { container, onChange } = build({ type: "apply_task_plan", config: { plano_id: "" } });



    await screen.findByText(
      "Each application creates the plan tasks in order and never duplicates — the application mark is the proof.",
    );
    const trigger = container.querySelector("button");
    expect(trigger, "o seletor não renderizou gatilho").not.toBeNull();
    fireEvent.click(trigger!);

    const option = await screen.findByText("Sent proposal");
    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledWith({
      type: "apply_task_plan",
      config: { plano_id: "proposta-enviada" },
    });
  });

  it("without a registered plan, it tells you where to register it instead of leaving the list silent", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { planos: [] } } as never);

    build({ type: "apply_task_plan", config: { plano_id: "" } });

    expect(
      await screen.findByText("No plans registered yet. Create one in Tasks › Plans."),
    ).toBeInTheDocument();
  });
});

describe("apply_task_plan applies the plan", () => {
  beforeEach(() => vi.mocked(aplicarPlanoDeTarefas).mockClear());

  it("the registered action calls the engine with the chosen plan and returns the result", async () => {
    const actionLocal = getAction("apply_task_plan");
    expect(actionLocal, "ação apply_task_plan não registrada").toBeDefined();

    const result = await actionLocal!.execute(ctx(), { plano_id: "proposta-enviada" });

    expect(aplicarPlanoDeTarefas).toHaveBeenCalledTimes(1);
    const order = vi.mocked(aplicarPlanoDeTarefas).mock.calls[0]![1] as PedidoDeAplicacao;
    expect(order).toMatchObject({
      organizationId: "org-1",
      leadId: "lead-1",
      planoId: "proposta-enviada",
      origem: "automation:rule-1",
    });
    expect(result).toEqual({
      type: "apply_task_plan",
      status: "success",
      detail: { plano_id: "proposta-enviada", ja_aplicado: false, tarefas: 1, task_ids: ["t1"] },
    });
  });
});
