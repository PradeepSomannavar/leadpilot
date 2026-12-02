import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ActionCtx } from "@/lib/automation/types";

vi.mock("@/lib/followup/enroll", () => ({
  enrollFollowupFlow: vi.fn(),
}));

import { enrollFollowupFlow } from "@/lib/followup/enroll";
import {
  EVENTO_SUBSTITUIDO_POR_REGRA,
  MOTIVO_SUBSTITUIDO_POR_REGRA,
  executeStartMessageFlow,
} from "@/lib/automation/actions/start-message-flow";

const enroll = vi.mocked(enrollFollowupFlow);
const POINTER = "11111111-1111-4111-8111-111111111111";

function baseCtx(context: Record<string, unknown>): ActionCtx {
  return {
    admin: {} as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Automação de teste",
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
    context,
  };
}

describe("executeStartMessageFlow", () => {
  beforeEach(() => {
    enroll.mockReset();
  });

  it("skip: no contact in context", async () => {
    const result = await executeStartMessageFlow(baseCtx({ lead: { id: "lead-1" } }), {
      flow_pointer_id: POINTER,
    });
    expect(result).toEqual({
      type: "start_message_flow",
      status: "skipped",
      detail: { reason: "no_contact" },
    });
    expect(enroll).not.toHaveBeenCalled();
  });

  it("skip: flow not yet published", async () => {
    enroll.mockResolvedValue({
      ok: false,
      code: "flow_not_active",
      message: "Fluxo não está ativo (precisa estar publicado).",
      status: 422,
    });
    const result = await executeStartMessageFlow(
      baseCtx({ contact: { id: "c-1" } }),
      { flow_pointer_id: POINTER },
    );
    expect(result.status).toBe("skipped");
    expect(result.detail).toEqual({ reason: "flow_not_active" });
    expect(enroll).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        organizationId: "org-1",
        pointerId: POINTER,
        contactId: "c-1",
        requestId: "rule:rule-1",
      }),
    );
  });

  it("uses lead contact_id when contact was not hydrated", async () => {
    enroll.mockResolvedValue({ ok: true, enrollment: { id: "enr-1" } });
    const result = await executeStartMessageFlow(
      baseCtx({ lead: { id: "lead-1", contact_id: "c-from-lead" } }),
      { flow_pointer_id: POINTER },
    );
    expect(result.status).toBe("success");
    expect(enroll).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ contactId: "c-from-lead" }),
    );
  });

  it("explicit live-enrollment failure (conflict)", async () => {
    enroll.mockResolvedValue({
      ok: false,
      code: "conflict",
      message: "já ativo",
      status: 409,
    });
    const result = await executeStartMessageFlow(
      baseCtx({ contact: { id: "c-1" } }),
      { flow_pointer_id: POINTER },
    );
    expect(result.status).toBe("failed");
    expect(result.error).toBe("live_enrollment_exists");
  });
});

describe("executeStartMessageFlow — replace_live_flow", () => {
  const OTHER = "22222222-2222-4222-8222-222222222222";
  const CONFLICT = { ok: false as const, code: "conflict", message: "já ativo", status: 409 };

  type Call = {
    tabela: string;
    op: "select" | "update" | "insert";
    valor?: Record<string, unknown>;
    filtros: Array<[string, unknown]>;
  };


  function adminFake(
    live: { id: string; pointer_id: string; status: string; current_node_id: string | null } | null,
    rowsOfUpdate = 1,
  ) {
    const calls: Call[] = [];
    const admin = {
      from(table: string) {
        const c: Call = { tabela: table, op: "select", filtros: [] };
        calls.push(c);
        const b = {
          select: () => b,
          eq: (k: string, v: unknown) => (c.filtros.push([k, v]), b),
          in: (k: string, v: unknown) => (c.filtros.push([k, v]), b),
          update: (v: Record<string, unknown>) => ((c.op = "update"), (c.valor = v), b),
          insert: async (v: Record<string, unknown>) => {
            c.op = "insert";
            c.valor = v;
            return { error: null };
          },
          maybeSingle: async () => ({ data: live, error: null }),
          then: (ok: (r: unknown) => unknown) =>
            ok({
              data: Array.from({ length: rowsOfUpdate }, () => ({ id: live?.id })),
              error: null,
            }),
        };
        return b;
      },
    };
    return { admin: admin as unknown as ActionCtx["admin"], chamadas: calls };
  }

  function ctxWith(admin: ActionCtx["admin"]): ActionCtx {
    return {
      ...baseCtx({ contact: { id: "c-1" } }),
      admin,
      ruleName: "Formulário do site · confirmação",
    };
  }

  beforeEach(() => {
    enroll.mockReset();
  });

  it("⭐ closes enrollment in ANOTHER flow, records why in its dossier and enrolls in this one", async () => {
    enroll
      .mockResolvedValueOnce(CONFLICT)
      .mockResolvedValueOnce({ ok: true, enrollment: { id: "enr-novo" } });
    const { admin, chamadas: calls } = adminFake({
      id: "enr-velho",
      pointer_id: OTHER,
      status: "active",
      current_node_id: "espera-1",
    });

    const r = await executeStartMessageFlow(ctxWith(admin), {
      flow_pointer_id: POINTER,
      replace_live_flow: true,
    });

    expect(r).toEqual({
      type: "start_message_flow",
      status: "success",
      detail: {
        enrollment_id: "enr-novo",
        replaced_enrollment_id: "enr-velho",
        replaced_pointer_id: OTHER,
      },
    });
    expect(enroll).toHaveBeenCalledTimes(2);

    const update = calls.find((c) => c.op === "update");
    expect(update?.tabela).toBe("followup_enrollments");
    expect(update?.valor).toMatchObject({
      status: "cancelled",
      cancel_reason: MOTIVO_SUBSTITUIDO_POR_REGRA,
      next_eval_at: null,
    });

    expect(update?.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["id", "enr-velho"],
        ["status", ["active", "waiting_reply"]],
      ]),
    );

    const event = calls.find((c) => c.op === "insert");
    expect(event?.tabela).toBe("followup_enrollment_events");
    expect(event?.valor).toMatchObject({
      organization_id: "org-1",
      enrollment_id: "enr-velho",
      node_id: "espera-1",
      event_type: EVENTO_SUBSTITUIDO_POR_REGRA,
      payload: {
        rule_id: "rule-1",
        rule_name: "Formulário do site · confirmação",
        new_pointer_id: POINTER,
      },
    });
  });

  it("does not restart the SAME flow: the contact is already enrolled", async () => {
    enroll.mockResolvedValue(CONFLICT);
    const { admin, chamadas: calls } = adminFake({
      id: "enr-velho",
      pointer_id: POINTER,
      status: "waiting_reply",
      current_node_id: "x",
    });

    const r = await executeStartMessageFlow(ctxWith(admin), {
      flow_pointer_id: POINTER,
      replace_live_flow: true,
    });

    expect(r).toMatchObject({
      status: "failed",
      error: "live_enrollment_exists",
      detail: { reason: "same_flow" },
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
    expect(enroll).toHaveBeenCalledTimes(1);
  });

  it.each(["paused_handoff", "paused_manual"])(
    "does not override flow %s: a person is handling it",
    async (status) => {
      enroll.mockResolvedValue(CONFLICT);
      const { admin, chamadas: calls } = adminFake({
        id: "enr-velho",
        pointer_id: OTHER,
        status,
        current_node_id: "x",
      });

      const r = await executeStartMessageFlow(ctxWith(admin), {
        flow_pointer_id: POINTER,
        replace_live_flow: true,
      });

      expect(r).toMatchObject({ status: "failed", detail: { reason: "live_enrollment_paused" } });
      expect(calls.some((c) => c.op === "update" || c.op === "insert")).toBe(false);
      expect(enroll).toHaveBeenCalledTimes(1);
    },
  );

  it("without the option, nothing changes: the rule never checks live enrollment", async () => {
    enroll.mockResolvedValue(CONFLICT);
    const { admin, chamadas: calls } = adminFake({
      id: "enr-velho",
      pointer_id: OTHER,
      status: "active",
      current_node_id: "x",
    });

    const r = await executeStartMessageFlow(ctxWith(admin), { flow_pointer_id: POINTER });

    expect(r).toMatchObject({ status: "failed", error: "live_enrollment_exists" });
    expect(calls).toHaveLength(0);
  });

  it("race: engine closed enrollment before UPDATE — tries once and returns any remaining conflict", async () => {
    enroll.mockResolvedValue(CONFLICT);
    const { admin, chamadas: calls } = adminFake(
      { id: "enr-velho", pointer_id: OTHER, status: "active", current_node_id: "x" },
      0,
    );

    const r = await executeStartMessageFlow(ctxWith(admin), {
      flow_pointer_id: POINTER,
      replace_live_flow: true,
    });

    expect(r).toMatchObject({ status: "failed", detail: { reason: "live_enrollment_exists" } });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
    expect(enroll).toHaveBeenCalledTimes(2);
  });
});
