import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx } from "@/lib/automation/types";

vi.mock("@/lib/followup/enroll", () => ({ enrollFollowupFlow: vi.fn() }));
vi.mock("@/lib/followup/customer-service", () => ({ startCustomerServiceFlow: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/customer-service/automation-source", () => ({ serviceForAutomation: vi.fn() }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: vi.fn() }));

import { serviceForAutomation } from "@/lib/customer-service/automation-source";
import { executeStartMessageFlow } from "@/lib/automation/actions/start-message-flow";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { startCustomerServiceFlow } from "@/lib/followup/customer-service";
import { enrollFollowupFlow } from "@/lib/followup/enroll";
import { isModuleEnabled } from "@/lib/installation/modules";

const enroll = vi.mocked(enrollFollowupFlow);
const start = vi.mocked(startCustomerServiceFlow);
const ofPool = vi.mocked(getRequestPool);
const service = vi.mocked(serviceForAutomation);
const mod = vi.mocked(isModuleEnabled);

const POINTER = "11111111-1111-4111-8111-111111111111";

function baseCtx(): ActionCtx {
  return {
    admin: {} as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Automação de teste",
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
    context: { contact: { id: "c-1" } },
  };
}

describe("start_message_flow — surface chooses the path (#2647)", () => {
  beforeEach(() => {
    enroll.mockReset();
    start.mockReset();
    ofPool.mockReset();
    service.mockReset();
    mod.mockReset();
    mod.mockResolvedValue(true);
  });

  it("without a declared surface, still enrolls in follow-up as before", async () => {
    enroll.mockResolvedValue({ ok: true, enrollment: { id: "enr-1" } });

    const result = await executeStartMessageFlow(baseCtx(), { flow_pointer_id: POINTER });

    expect(result).toEqual({
      type: "start_message_flow",
      status: "success",
      detail: { enrollment_id: "enr-1" },
    });
    expect(enroll).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: "org-1", pointerId: POINTER, contactId: "c-1" }),
    );

    expect(ofPool).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("'atendimento' surface resolves and arms the published customer-service flow", async () => {
    const pool = { nome: "pool-falso" } as unknown as ReturnType<typeof getRequestPool>;
    ofPool.mockReturnValue(pool);
    service.mockResolvedValue({ conversation_id: "conv-1" } as never);
    start.mockResolvedValue("enr-2");

    const result = await executeStartMessageFlow(baseCtx(), {
      flow_pointer_id: POINTER,
      surface: "atendimento",
    });

    expect(result).toEqual({
      type: "start_message_flow",
      status: "success",
      detail: { enrollment_id: "enr-2" },
    });


    expect(start).toHaveBeenCalledWith(pool, {
      organizationId: "org-1",
      contactId: "c-1",
      flowPointerId: POINTER,
      conversationId: "conv-1",
      origem: "automacao",
    });
    expect(enroll).not.toHaveBeenCalled();
  });

  it("a script that did not start becomes an explained skip, not silence", async () => {
    const pool = { nome: "pool-falso" } as unknown as ReturnType<typeof getRequestPool>;
    ofPool.mockReturnValue(pool);
    service.mockResolvedValue({ conversation_id: "conv-1" } as never);
    start.mockResolvedValue(null);

    const result = await executeStartMessageFlow(baseCtx(), {
      flow_pointer_id: POINTER,
      surface: "atendimento",
    });

    expect(result.status).toBe("skipped");
    expect(result.detail).toEqual({ reason: "roteiro_nao_iniciado" });
  });

  it.each([undefined, "atendimento"])(
    "opted-out contact is not enrolled (surface=%s)",
    async (surface) => {
      const ctx = baseCtx();
      ctx.context = { contact: { id: "c-1", is_blocked: true } };

      const result = await executeStartMessageFlow(ctx, { flow_pointer_id: POINTER, surface });

      expect(result).toEqual({
        type: "start_message_flow",
        status: "skipped",
        detail: { reason: "contact_blocked" },
      });
      expect(enroll).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    },
  );

  it("with customer-service flows disabled, does not arm an unattended script", async () => {
    mod.mockResolvedValue(false);

    const result = await executeStartMessageFlow(baseCtx(), {
      flow_pointer_id: POINTER,
      surface: "atendimento",
    });

    expect(result).toEqual({
      type: "start_message_flow",
      status: "skipped",
      detail: { reason: "modulo_desligado" },
    });
    expect(mod).toHaveBeenCalledWith(expect.anything(), "fluxos_atendimento");
    expect(start).not.toHaveBeenCalled();
    expect(ofPool).not.toHaveBeenCalled();
  });
});
