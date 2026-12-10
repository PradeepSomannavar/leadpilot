import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { crmListTeamMembers } from "@/lib/mcp/tools/operations";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const MEMBER = "11111111-1111-4111-8111-111111111111";
const NAME_EXPECTED = "Joana da Silva";

function doSupabase() {
  const rows = [
    {
      user_id: MEMBER,
      role: "manager",
      accepted_at: "2026-01-01T00:00:00Z",
      created_at: "2026-01-01T00:00:00Z",
    },
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    is: () => chain,
    in: () => chain,
    order: () => chain,
    then: (response: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(response),
  };
  return {
    from: () => chain,
    rpc: (
      functionValue: string,
      args: { p_org: string; p_ids: string[] },
    ): Promise<{ data: unknown; error: unknown }> => {
      if (functionValue !== "fn_nomes_dos_membros") {
        return Promise.resolve({ data: null, error: { message: "rpc inesperado" } });
      }
      return Promise.resolve({
        data: args.p_ids.map((id) => ({ user_id: id, full_name: NAME_EXPECTED, email: null })),
        error: null,
      });
    },
  };
}

function doCtx(supabase = doSupabase()): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "run_1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: supabase as any,
  } as McpContext;
}

interface RowTime {
  user_id: string;
  nome: string | null;
  papel: string;
}

describe("crm_list_team_members", () => {
  it("each member comes with `nome`, so the rule mentions people and not UUID (#1539)", async () => {
    const response = (await crmListTeamMembers.handler({}, doCtx())) as { time: RowTime[] };

    expect(response.time).toHaveLength(1);
    expect(response.time[0]?.nome).toBe(NAME_EXPECTED);
    expect(response.time[0]?.user_id).toBe(MEMBER);
    expect(response.time[0]?.papel).toBe("manager");
  });

  it("follows WITHOUT email: personal identity does not enter the context of the model", async () => {
    const response = (await crmListTeamMembers.handler({}, doCtx())) as { time: RowTime[] };

    for (const person of response.time) {
      expect(Object.keys(person)).not.toContain("email");
    }
    expect(JSON.stringify(response.time)).not.toContain("@");
  });

  it("name lookup failing ⇒ `nome: null`, never entire call breaking", async () => {
    const supabase = doSupabase();


    supabase.rpc = () =>
      Promise.resolve({ data: null, error: { message: "permission denied for function" } });

    const response = (await crmListTeamMembers.handler({}, doCtx(supabase))) as {
      time: RowTime[];
    };

    expect(response.time[0]?.user_id).toBe(MEMBER);
    expect(response.time[0]?.nome).toBeNull();
  });
});
