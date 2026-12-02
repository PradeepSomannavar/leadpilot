import { describe, expect, it, vi } from "vitest";

const originRpc = vi.hoisted(() => vi.fn(async (_fn: string, _args: unknown) => ({ data: null, error: null })));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: originRpc }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));


vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/create-or-move-lead";
import { resultadoParaRecibo } from "@/lib/automation/resultado-para-recibo";
import type { ActionCtx } from "@/lib/automation/types";
import { ORG_ID, PIPE, etapa, funilRow, makeDb, negocio } from "@/tests/helpers/stages-db-double";

const ORIGIN_STAGE = etapa({ id: "novo", name: "New lead", position: 1000 });
const LOST_STAGE = etapa({ id: "perdido", name: "Lost", position: 3000, is_lost: true });
const MIDDLE_STAGE = etapa({ id: "triagem", name: "Triagem", position: 2000 });

function ctxWithLead(admin: ActionCtx["admin"]): ActionCtx {
  return {
    admin,
    organizationId: ORG_ID,
    ruleId: "rule-1",
    ruleName: "Automacao de etapa parada",
    event: {} as ActionCtx["event"],
    requestId: "req-1",
    context: { lead: { id: "lead-1", pipeline_id: PIPE, status: "open" } },
  };
}

function ctxWithContact(admin: ActionCtx["admin"]): ActionCtx {
  return {
    admin,
    organizationId: ORG_ID,
    ruleId: "rule-1",
    ruleName: "Automacao de etiqueta no contato",
    event: {} as ActionCtx["event"],
    requestId: "req-1",
    context: { contact: { id: "contato-1", name: "Fulano", phone_number: "5511999999999" } },
  };
}

function dbWithDealOpen() {
  return makeDb({
    contacts: [{ id: "contato-1", organization_id: ORG_ID }],
    pipelines: [funilRow({ id: PIPE, name: "Funil comercial" })],
    stages: [ORIGIN_STAGE, MIDDLE_STAGE, LOST_STAGE],
    leads: [
      negocio("lead-1", "novo", { status: "open", contact_id: "contato-1", updated_at: "2026-11-09T10:00:00.000Z" }),
    ],
  });
}

describe("(a) create_or_move_lead moves to a lost stage WITH the chosen reason (#4297)", () => {
  it("deal from the event: writes the configured lost_reason", async () => {
    const db = dbWithDealOpen();
    const action = getAction("create_or_move_lead");
    expect(action).toBeDefined();

    const result = await action!.execute(ctxWithLead(db.client as unknown as ActionCtx["admin"]), {
      pipeline_id: PIPE,
      stage_id: "perdido",
      lost_reason: "price",
    });

    expect(result).toEqual({ type: "create_or_move_lead", status: "success", detail: { moved: "lead-1" } });
    const row = db.tabelas.crm_leads.find((l) => l.id === "lead-1");
    expect(row?.stage_id).toBe("perdido");
    expect(row?.lost_reason).toBe("price");
  });

  it("CONTACT trigger through the other handler path: writes the same reason", async () => {
    const db = dbWithDealOpen();
    const action = getAction("create_or_move_lead");

    const result = await action!.execute(ctxWithContact(db.client as unknown as ActionCtx["admin"]), {
      pipeline_id: PIPE,
      stage_id: "perdido",
      lost_reason: "no_response",
    });

    expect(result).toEqual({ type: "create_or_move_lead", status: "success", detail: { moved: "lead-1" } });
    expect(db.tabelas.crm_leads.find((l) => l.id === "lead-1")?.lost_reason).toBe("no_response");
  });

  it("a noncanonical reason REGISTERED in the pipeline is also accepted", async () => {
    const db = makeDb({
      contacts: [{ id: "contato-1", organization_id: ORG_ID }],
      pipelines: [
        funilRow({
          id: PIPE,
          name: "Funil comercial",
          settings: { lost_reasons: [{ label: "Sem orçamento aprovado" }] },
        }),
      ],
      stages: [ORIGIN_STAGE, LOST_STAGE],
      leads: [negocio("lead-1", "novo", { status: "open", updated_at: "2026-11-09T10:00:00.000Z" })],
    });
    const action = getAction("create_or_move_lead");

    const result = await action!.execute(ctxWithLead(db.client as unknown as ActionCtx["admin"]), {
      pipeline_id: PIPE,
      stage_id: "perdido",
      lost_reason: "Sem orçamento aprovado",
    });

    expect(result.status).toBe("success");
    expect(db.tabelas.crm_leads.find((l) => l.id === "lead-1")?.lost_reason).toBe("Sem orçamento aprovado");
  });
});

describe("(b) an OLD rule without a reason does not move and the receipt shows the real code (#4297)", () => {
  it("fails with lost_reason_required and leaves the card in its source stage", async () => {
    const db = dbWithDealOpen();
    const action = getAction("create_or_move_lead");


    const result = await action!.execute(ctxWithLead(db.client as unknown as ActionCtx["admin"]), {
      pipeline_id: PIPE,
      stage_id: "perdido",
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBe("lost_reason_required");


    expect(resultadoParaRecibo(result).error).toBe("lost_reason_required");

    const row = db.tabelas.crm_leads.find((l) => l.id === "lead-1");
    expect(row?.stage_id).toBe("novo");
    expect(row?.lost_reason ?? null).toBeNull();
  });

  it("no reason is invented: the stage write never reaches the database", async () => {
    const db = dbWithDealOpen();
    const action = getAction("create_or_move_lead");

    await action!.execute(ctxWithLead(db.client as unknown as ActionCtx["admin"]), {
      pipeline_id: PIPE,
      stage_id: "perdido",
    });

    const writesInLead = db.escritas.filter((e) => e.table === "crm_leads" && e.tipo === "update");
    expect(writesInLead).toEqual([]);
  });
});

describe("(e) a stage that is NOT a lost stage still requires no reason (#4297)", () => {
  it("moves to an ordinary stage without lost_reason in config and does not write lost_reason", async () => {
    const db = dbWithDealOpen();
    const action = getAction("create_or_move_lead");

    const result = await action!.execute(ctxWithLead(db.client as unknown as ActionCtx["admin"]), {
      pipeline_id: PIPE,
      stage_id: "triagem",
    });

    expect(result).toEqual({ type: "create_or_move_lead", status: "success", detail: { moved: "lead-1" } });
    const row = db.tabelas.crm_leads.find((l) => l.id === "lead-1");
    expect(row?.stage_id).toBe("triagem");
    expect(row?.lost_reason ?? null).toBeNull();
  });
});
