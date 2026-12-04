import { describe, expect, it } from "vitest";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/assign-owner";
import { CABECALHO_DO_ASSISTIDO } from "@/lib/automation/parada-no-assistido";
import type { ActionCtx } from "@/lib/automation/types";

const PERSON = "11111111-1111-4111-8111-111111111111";

type Write = { alvo: string; cabecalhos?: Record<string, string> };

function builder(target: string, writes: Write[], answer: { data: unknown; error: null }) {
  const record: Write = { alvo: target };
  if (target.startsWith("rpc:")) writes.push(record);
  const b = {
    select: () => b,
    eq: () => b,
    is: () => b,
    update: () => {
      writes.push(record);
      return b;
    },
    maybeSingle: () => b,
    setHeader(name: string, value: string) {
      record.cabecalhos = { ...(record.cabecalhos ?? {}), [name]: value };
      return b;
    },
    then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) => Promise.resolve(answer).then(ok, failure),
  };
  return b;
}

function adminFalse() {
  const writes: Write[] = [];
  const admin = {
    from: (table: string) =>
      builder(table, writes, {
        data: table === "user_organizations" ? { user_id: PERSON, role: "agent" } : null,
        error: null,
      }),
    rpc: (fn: string) => builder(`rpc:${fn}`, writes, { data: { user_id: PERSON, posicao: 1 }, error: null }),
    auth: { admin: { getUserById: async () => ({ data: { user: { user_metadata: { full_name: "Ana" } } }, error: null }) } },
  };
  return { admin, escritas: writes };
}

function ctx(admin: unknown, metadata: Record<string, unknown>): ActionCtx {
  return {
    admin: admin as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-a",
    ruleName: "Regra A: passa o negócio",
    requestId: "req-1",
    event: { id: "evt-1", organization_id: "org-1", event_type: "lead.stage_changed", metadata } as ActionCtx["event"],
    context: { lead: { id: "lead-1", contact_id: null } },
  };
}

const MARCADO = { actor_type: "ai_agent", actor_operation_mode: "assisted" };
const WITHOUT_BRAND = { actor_type: "ai_agent" };

describe("assign_owner inherits the tag from the assisted", () => {
  it("fixed mode, unattended AI event: the owner's UPDATE takes the header", async () => {
    const { admin, escritas: writes } = adminFalse();
    const r = await getAction("assign_owner")!.execute(ctx(admin, MARCADO), { user_id: PERSON });
    expect(r.status).toBe("success");
    const write = writes.find((e) => e.alvo === "crm_leads");
    expect(write?.cabecalhos).toEqual({ [CABECALHO_DO_ASSISTIDO]: "assisted" });
  });

  it("rotation, AI event in the attended: the function that records the owner receives the header", async () => {
    const { admin, escritas: writes } = adminFalse();
    const r = await getAction("assign_owner")!.execute(ctx(admin, MARCADO), { modo: "rodizio", fila: [] });
    expect(r.status).toBe("success");
    const call = writes.find((e) => e.alvo === "rpc:fn_automation_rodizio_atribuir");
    expect(call?.cabecalhos).toEqual({ [CABECALHO_DO_ASSISTIDO]: "assisted" });
  });

  it("CONTROL: the same event without the brand does not have a header in either path", async () => {
    const fixed = adminFalse();
    expect((await getAction("assign_owner")!.execute(ctx(fixed.admin, WITHOUT_BRAND), { user_id: PERSON })).status).toBe("success");
    const write = fixed.escritas.find((e) => e.alvo === "crm_leads");
    expect(write).toBeDefined();
    expect(write?.cabecalhos).toBeUndefined();

    const rotation = adminFalse();
    expect(
      (await getAction("assign_owner")!.execute(ctx(rotation.admin, WITHOUT_BRAND), { modo: "rodizio", fila: [] })).status,
    ).toBe("success");
    const call = rotation.escritas.find((e) => e.alvo === "rpc:fn_automation_rodizio_atribuir");
    expect(call).toBeDefined();
    expect(call?.cabecalhos).toBeUndefined();
  });
});
