import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcAdmin = vi.hoisted(() => vi.fn(async (fnLocal: string, argsLocal: unknown) => ({ data: null, error: null })));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: rpcAdmin }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/create-or-move-lead";
import { CABECALHO_DO_ASSISTIDO } from "@/lib/automation/parada-no-assistido";
import type { ActionCtx } from "@/lib/automation/types";
import { ORG_ID, PIPE, etapa, funilRow, makeDb, negocio } from "@/tests/helpers/stages-db-double";

const ORIGIN = etapa({ id: "novo", name: "New lead", position: 1000 });
const GAIN = etapa({ id: "ganho", name: "Won", position: 3000, is_won: true });

function ctx(admin: ActionCtx["admin"], metadata: Record<string, unknown>): ActionCtx {
  return {
    admin,
    organizationId: ORG_ID,
    ruleId: "rule-a",
    ruleName: "Regra A: leva ao ganho",
    event: { id: "evt-1", organization_id: ORG_ID, event_type: "lead.stage_changed", metadata } as ActionCtx["event"],
    requestId: "req-1",
    context: { lead: { id: "lead-1", pipeline_id: PIPE, status: "open" } },
  };
}

function db() {
  return makeDb({
    pipelines: [funilRow({ id: PIPE, name: "Funil comercial" })],
    stages: [ORIGIN, GAIN],
    leads: [negocio("lead-1", "novo", { status: "open", updated_at: "2026-11-09T10:00:00.000Z" })],
  });
}

function metadataOfEventEmitted(): Record<string, unknown> | undefined {
  const call = rpcAdmin.mock.calls.find(
    ([fn, args]) => fn === "emit_event" && (args as { p_event_type?: string }).p_event_type === "lead.stage_changed",
  );
  return (call?.[1] as { p_metadata?: Record<string, unknown> } | undefined)?.p_metadata;
}

beforeEach(() => rpcAdmin.mockClear());

describe("create_or_move_lead inherits the assisted tag", () => {
  it("unattended AI event: the movement takes the header and the derived event takes the tag", async () => {
    const database = db();
    const r = await getAction("create_or_move_lead")!.execute(
      ctx(database.client as unknown as ActionCtx["admin"], { actor_type: "ai_agent", actor_operation_mode: "assisted" }),
      { pipeline_id: PIPE, stage_id: "ganho" },
    );

    expect(r.status).toBe("success");
    const write = database.escritas.find((e) => e.tipo === "update" && e.table === "crm_leads");
    expect(write?.cabecalhos).toEqual({ [CABECALHO_DO_ASSISTIDO]: "assisted" });
    expect(metadataOfEventEmitted()).toMatchObject({ actor_type: "webhook_source", actor_operation_mode: "assisted" });
  });

  it("CONTROL: the same movement per event without the brand takes neither one nor the other", async () => {
    const database = db();
    const r = await getAction("create_or_move_lead")!.execute(
      ctx(database.client as unknown as ActionCtx["admin"], { actor_type: "ai_agent" }),
      { pipeline_id: PIPE, stage_id: "ganho" },
    );

    expect(r.status).toBe("success");
    const write = database.escritas.find((e) => e.tipo === "update" && e.table === "crm_leads");
    expect(write).toBeDefined();
    expect(write?.cabecalhos).toBeUndefined();
    const goal = metadataOfEventEmitted();
    expect(goal).toBeDefined();
    expect(goal).not.toHaveProperty("actor_operation_mode");
  });
});
