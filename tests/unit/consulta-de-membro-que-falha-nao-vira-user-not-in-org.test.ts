import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/assign-owner";
import type { ActionCtx } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "88800000-0000-4000-8000-000000000001";
const MANAGER = "88800000-0000-4000-8000-000000000002";
const LEAD = "88800000-0000-4000-8000-000000000003";


type AnswerOfQuery = { data: unknown; error: { message: string } | null };


type Write = { tabela: string; valores: Record<string, unknown> };

function database(answer: AnswerOfQuery, writes: Write[]): SupabaseClient {
  const table = (name: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "is", "order", "limit"]) chain[m] = () => chain;
    chain.maybeSingle = async () => answer;
    chain.update = (values: Record<string, unknown>) => {
      writes.push({ tabela: name, valores: values });
      return chain;
    };
    chain.then = (resolve: (v: { error: null }) => unknown) => resolve({ error: null });
    return chain;
  };
  return { from: table } as unknown as SupabaseClient;
}

function ctx(admin: SupabaseClient): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: "88800000-0000-4000-8000-000000000004",
    ruleName: "Automação de teste",
    event: {
      id: "88800000-0000-4000-8000-000000000005",
      organization_id: ORG,
      event_type: "lead.created",
      entity_kind: "lead",
      entity_id: LEAD,
      payload: { lead_id: LEAD },
      metadata: {},
      consumed_by: [],
      attempts: 0,
    } as unknown as EventRow,
    context: { lead: { id: LEAD } },
    requestId: "test-request-id",
  };
}

const MEMBER_ACTIVE = { user_id: MANAGER, role: "manager" };

describe("assign_owner — failed member query does not become user_not_in_org", () => {
  it("active member: assigns the lead and history tells the user", async () => {
    const writes: Write[] = [];
    const result = await getAction("assign_owner")!.execute(ctx(database({ data: MEMBER_ACTIVE, error: null }, writes)), {
      user_id: MANAGER,
    });

    expect(result).toEqual({ type: "assign_owner", status: "success", detail: { user_id: MANAGER } });
    expect(writes.map((e) => e.tabela)).toEqual(["crm_leads"]);
    expect(writes[0]!.valores.owner_user_id).toBe(MANAGER);
    expect(writes[0]!.valores.owner_kind).toBe("user");
    expect(writes[0]!.valores.owner_agent_id).toBeNull();
  });

  it("missing member (data: null, error: null): user_not_in_org, and the lead is not touched", async () => {
    const writes: Write[] = [];
    const result = await getAction("assign_owner")!.execute(ctx(database({ data: null, error: null }, writes)), {
      user_id: MANAGER,
    });

    expect(result.status).toBe("failed");
    expect(result.error).toBe("user_not_in_org");
    expect(writes).toEqual([]);
  });

  it("query with error (network/bank outside): transient failure with error message", async () => {
    const writes: Write[] = [];
    const error = { message: "TypeError: fetch failed" };
    const admin = database({ data: null, error: error }, writes);



    expect((await admin.from("user_organizations").select("user_id, role").maybeSingle()).error).toEqual(error);

    const result = await getAction("assign_owner")!.execute(ctx(admin), { user_id: MANAGER });

    expect(result.status).toBe("failed");
    expect(result.error, "quem falhou foi a infraestrutura, não a configuração do operador").not.toBe(
      "user_not_in_org",
    );
    expect(result.error).toBe("membro_indeterminado");
    expect(result.detail).toEqual({ reason: "membro_indeterminado", erro: "TypeError: fetch failed" });
    expect(writes).toEqual([]);
  });

  it("ensures that the trio owner_user_id, owner_kind='user' and owner_agent_id=null is always recorded", async () => {
    const writes: Write[] = [];
    const result = await getAction("assign_owner")!.execute(
      ctx(database({ data: MEMBER_ACTIVE, error: null }, writes)),
      { user_id: MANAGER },
    );

    expect(result.status).toBe("success");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.valores).toMatchObject({
      owner_user_id: MANAGER,
      owner_agent_id: null,
      owner_kind: "user",
    });
  });
});
