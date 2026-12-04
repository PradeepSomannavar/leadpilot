import { describe, it, expect, vi } from "vitest";
import type { ActionCtx } from "@/lib/automation/types";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/assign-owner";
import { sufixoDoMembro } from "@/lib/users/rotulo-do-atendente";

const PERSON = "11111111-1111-4111-8111-111111111111";

function adminFake(rpc: { data: unknown; error: { message: string } | null }, name: string | null = "Ana") {
  return {
    rpc: vi.fn().mockResolvedValue(rpc),
    auth: {
      admin: {
        getUserById: vi.fn().mockResolvedValue({
          data: { user: name ? { user_metadata: { full_name: name } } : { user_metadata: {} } },
          error: null,
        }),
      },
    },
  };
}

function ctx(admin: ReturnType<typeof adminFake>, lead: { id: string } | null = { id: "lead-1" }): ActionCtx {
  return {
    admin: admin as unknown as ActionCtx["admin"],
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
    context: lead ? { lead } : {},
  };
}

const ROTATION = { modo: "rodizio", fila: [{ user_id: PERSON, pausado: false }] };

describe("assign_owner in round-robin mode", () => {
  it("calls the function with the rule, lead and event, and writes the rotation message", async () => {
    const admin = adminFake({ data: { user_id: PERSON, posicao: 2 }, error: null });
    const r = await getAction("assign_owner")!.execute(ctx(admin), ROTATION);

    expect(admin.rpc).toHaveBeenCalledWith("fn_automation_rodizio_atribuir", {
      p_org: "org-1",
      p_rule: "rule-1",
      p_lead: "lead-1",

      p_event: "evt-1",
    });
    expect(r).toEqual({
      type: "assign_owner",
      status: "success",
      detail: { user_id: PERSON, posicao: 2, nome: "Ana", explicacao: "Ana's turn, position 2 in the rotation queue." },
    });
  });

  it("without a profile name, uses the validation label rather than failing or exposing a UUID (#3023)", async () => {
    const admin = adminFake({ data: { user_id: PERSON, posicao: 1 }, error: null }, null);
    const r = await getAction("assign_owner")!.execute(ctx(admin), ROTATION);
    expect(r.status).toBe("success");
    expect(r.detail?.explicacao).toBe(`Vez de Atendente ${sufixoDoMembro(PERSON)}, posição 1 da fila do rodízio.`);
    expect(r.detail?.explicacao).not.toContain("11111111");
  });

  it("nobody available (paused or outside the team) is skipped with a reason", async () => {
    const admin = adminFake({ data: { motivo: "ninguem_disponivel" }, error: null });
    const r = await getAction("assign_owner")!.execute(ctx(admin), ROTATION);
    expect(r).toEqual({ type: "assign_owner", status: "skipped", detail: { reason: "ninguem_disponivel" } });
  });

  it("a rule without rotation and an external lead fail with the code", async () => {
    const withoutRotation = await getAction("assign_owner")!.execute(ctx(adminFake({ data: { motivo: "sem_rodizio" }, error: null })), ROTATION);
    expect(withoutRotation).toEqual({ type: "assign_owner", status: "failed", error: "sem_rodizio" });
    const withoutLead = await getAction("assign_owner")!.execute(ctx(adminFake({ data: { motivo: "lead_nao_encontrado" }, error: null })), ROTATION);
    expect(withoutLead).toEqual({ type: "assign_owner", status: "failed", error: "lead_nao_encontrado" });
  });

  it("RPC errors fail with the message, without inventing an owner", async () => {
    const admin = adminFake({ data: null, error: { message: "connection reset" } });
    const r = await getAction("assign_owner")!.execute(ctx(admin), ROTATION);
    expect(r).toEqual({ type: "assign_owner", status: "failed", error: "connection reset" });
    expect(admin.auth.admin.getUserById).not.toHaveBeenCalled();
  });

  it("without a lead in context, does not call the function", async () => {
    const admin = adminFake({ data: null, error: null });
    const r = await getAction("assign_owner")!.execute(ctx(admin, null), ROTATION);
    expect(r).toEqual({ type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } });
    expect(admin.rpc).not.toHaveBeenCalled();
  });
});
