import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ActionCtx } from "@/lib/automation/types";

vi.mock("@/lib/tarefas/criar-tarefa", () => ({ createInternalTask: vi.fn() }));

import { createInternalTask } from "@/lib/tarefas/criar-tarefa";
import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/create-task";

const create = vi.mocked(createInternalTask);
const CONFIG = { titulo: "Turn on", vence_em_dias: 1, atribuir_a: "dono_do_lead", prioridade: "high" };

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
      event_type: "lead.created",
      entity_kind: "crm_lead",
      entity_id: "lead-1",
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: { lead: { id: "lead-1" } },
  };
}



describe("create_task: rejection status", () => {
  beforeEach(() => create.mockReset());

  it("failed INSERT returns failed with the error", async () => {
    create.mockResolvedValue({ ok: false, codigo: "falha", erro: "connection reset" });
    const r = await getAction("create_task")!.execute(ctx(), CONFIG);
    expect(r).toEqual({ type: "create_task", status: "failed", error: "connection reset" });
  });

  it("configuration rejection (sem_dono) remains skipped", async () => {
    create.mockResolvedValue({ ok: false, codigo: "sem_dono" });
    const r = await getAction("create_task")!.execute(ctx(), CONFIG);
    expect(r).toEqual({ type: "create_task", status: "skipped", detail: { reason: "sem_dono" } });
  });
});
