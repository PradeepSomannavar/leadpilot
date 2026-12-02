import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ActionCtx } from "@/lib/automation/types";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { audit } from "@/lib/audit";
import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/set-lead-date-field";

const auditLocal = vi.mocked(audit);

type Response = { data: unknown; error: { message: string } | null };

function adminFake(deliveries: Record<string, Response | (() => Response)>) {
  const tablesRead: string[] = [];
  const rpc: Array<{ nome: string; args: Record<string, unknown> }> = [];
  let rpcResponse: Response = { data: { data_toxina: "2026-03-09" }, error: null };

  const chain = (table: string) => {
    const api: Record<string, unknown> = {};
    for (const method of ["select", "eq", "order", "limit", "in"]) {
      api[method] = () => api;
    }
    api.maybeSingle = async () => {
      const delivery = deliveries[table] ?? { data: null, error: null };
      return typeof delivery === "function" ? delivery() : delivery;
    };


    api.then = (ok: (v: Response) => unknown, error: (e: unknown) => unknown) => {
      const delivery = deliveries[table] ?? { data: null, error: null };
      return Promise.resolve(typeof delivery === "function" ? delivery() : delivery).then(ok, error);
    };
    return api;
  };

  const admin = {
    from: (table: string) => {
      tablesRead.push(table);
      return chain(table);
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpc.push({ nome: name, args });
      return rpcResponse;
    },
  };

  return {
    admin: admin as unknown as ActionCtx["admin"],
    tabelasLidas: tablesRead,
    rpc,
    responderRpc: (response: Response) => {
      rpcResponse = response;
    },
  };
}

const PIPELINE = "11111111-1111-4111-8111-111111111111";
const CONFIG = { pipeline_id: PIPELINE, campo: "data_toxina" };


const SETTINGS_WITH_DATE = {
  fields: [{ key: "data_toxina", label: "Data da toxina", type: "date" }],
};

function ctxOf(
  admin: ActionCtx["admin"],
  context: Record<string, unknown>,
): ActionCtx {
  return {
    admin,
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Manutenção da toxina",
    requestId: "evt-1",
    event: {
      id: "evt-1",
      organization_id: "org-1",
      event_type: "appointment.completed",
      entity_kind: "calendar_appointment",
      entity_id: "ap-1",
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: context,
  };
}

const APPOINTMENT = { id: "ap-1", starts_at: "2026-03-10T02:30:00Z", contact_id: "c-1" };

describe("set_lead_date_field: appointment date in the deal field", () => {
  beforeEach(() => auditLocal.mockClear());

  it("writes the ORGANIZATION's calendar day: 23:30 in Brasília does not become the next day", async () => {
    const fake = adminFake({
      organizations: { data: { timezone: "America/Sao_Paulo" }, error: null },
      crm_pipelines: { data: { settings: SETTINGS_WITH_DATE }, error: null },
      crm_leads: { data: { id: "lead-aberto" }, error: null },
    });

    const result = await getAction("set_lead_date_field")!.execute(
      ctxOf(fake.admin, { appointment: APPOINTMENT, contact: { id: "c-1" } }),
      CONFIG,
    );

    expect(result).toEqual({
      type: "set_lead_date_field",
      status: "success",
      detail: { lead_id: "lead-aberto", campo: "data_toxina", data: "2026-03-09" },
    });

    expect(fake.rpc).toEqual([
      {
        nome: "fn_lead_anotar_campos",
        args: { p_org: "org-1", p_lead: "lead-aberto", p_campos: { data_toxina: "2026-03-09" } },
      },
    ]);
    expect(auditLocal).toHaveBeenCalledTimes(1);
  });

  it("without a deal in the event, writes to the contact's OPEN card in the chosen pipeline", async () => {
    const fake = adminFake({
      organizations: { data: { timezone: "America/Sao_Paulo" }, error: null },
      crm_pipelines: { data: { settings: SETTINGS_WITH_DATE }, error: null },

      crm_leads: { data: { id: "lead-c-1" }, error: null },
    });

    const result = await getAction("set_lead_date_field")!.execute(
      ctxOf(fake.admin, { appointment: APPOINTMENT, contact: { id: "c-1" } }),
      CONFIG,
    );

    expect(result.status).toBe("success");
    expect(fake.rpc[0]?.args.p_lead).toBe("lead-c-1");
    expect(fake.tabelasLidas).toContain("crm_leads");
  });

  it("a field that is not a deal DATE is not written because the scan would never read it", async () => {
    const fake = adminFake({
      organizations: { data: { timezone: "America/Sao_Paulo" }, error: null },
      crm_pipelines: {
        data: { settings: { fields: [{ key: "data_toxina", label: "Obs", type: "text" }] } },
        error: null,
      },
      crm_leads: { data: { id: "lead-aberto" }, error: null },
    });

    const result = await getAction("set_lead_date_field")!.execute(
      ctxOf(fake.admin, { appointment: APPOINTMENT, contact: { id: "c-1" } }),
      CONFIG,
    );

    expect(result).toEqual({
      type: "set_lead_date_field",
      status: "skipped",
      detail: { reason: "campo_nao_e_data" },
    });
    expect(fake.rpc).toEqual([]);
    expect(auditLocal).not.toHaveBeenCalled();
  });

  it("without an appointment in context, writes nothing: the appointment date is not 'today'", async () => {
    const fake = adminFake({
      organizations: { data: { timezone: "America/Sao_Paulo" }, error: null },
      crm_pipelines: { data: { settings: SETTINGS_WITH_DATE }, error: null },
    });

    const result = await getAction("set_lead_date_field")!.execute(
      ctxOf(fake.admin, { lead: { id: "lead-1", pipeline_id: PIPELINE } }),
      CONFIG,
    );

    expect(result).toEqual({
      type: "set_lead_date_field",
      status: "skipped",
      detail: { reason: "sem_compromisso" },
    });
    expect(fake.rpc).toEqual([]);
  });

  it("enrolls nobody in follow-up, leaving the one-live-follow-up slot available", async () => {
    const fake = adminFake({
      organizations: { data: { timezone: "America/Sao_Paulo" }, error: null },
      crm_pipelines: { data: { settings: SETTINGS_WITH_DATE }, error: null },
      crm_leads: { data: { id: "lead-aberto" }, error: null },
    });

    await getAction("set_lead_date_field")!.execute(
      ctxOf(fake.admin, { appointment: APPOINTMENT, contact: { id: "c-1" } }),
      CONFIG,
    );

    expect(fake.tabelasLidas).not.toContain("followup_enrollments");
    expect(fake.rpc.map((c) => c.nome)).toEqual(["fn_lead_anotar_campos"]);
  });
});
