import { describe, expect, it, vi } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import {
  crmAddCaseNote,
  crmCloseHumanCase,
  crmGetHumanCase,
  crmListAvailableAttendants,
  crmListHumanCases,
  crmResumeAiAttendance,
} from "@/lib/mcp/tools/escalation";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));

const queriesInPool: Array<{ sql: string; params: unknown[] }> = [];
let rowsAffected = 1;
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({
    query: (sql: string, params: unknown[]) => {
      queriesInPool.push({ sql, params });
      return Promise.resolve({ rows: [], rowCount: rowsAffected });
    },
  }),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const CONV = "44444444-4444-4444-8444-444444444444";
const CALLED = "33333333-3333-4333-8333-333333333333";
const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "99999999-9999-4999-8999-999999999999";


const NAMES_OF_USER: Record<string, string> = {
  [ANA]: "Ana Souza",
  [BRUNO]: "Bruno Lima",
};

interface Query {
  tabela: string;
  terminal: "maybeSingle" | "then";
}
type Resolve = (q: Query) => { data?: unknown; count?: number; error?: unknown };

function doSupabase(resolve: Resolve) {
  const from = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      update: () => chain,
      insert: () => Promise.resolve({ data: null, error: null }),
      maybeSingle: () => Promise.resolve(resolve({ tabela: table, terminal: "maybeSingle" })),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve(resolve({ tabela: table, terminal: "then" })).then(response),
    };
    return chain;
  };
  return {
    from,


    rpc: (functionValue: string, args: { p_org: string; p_ids: string[] }) => {
      if (functionValue === "fn_nomes_dos_membros") {
        const ofOrg = args.p_org === ORG ? Object.keys(NAMES_OF_USER) : [];
        return Promise.resolve({
          data: args.p_ids
            .filter((id) => ofOrg.includes(id))
            .map((id) => ({ user_id: id, full_name: NAMES_OF_USER[id] ?? null, email: null })),
          error: null,
        });
      }
      return Promise.resolve({ data: [{ id: CONV }], error: null });
    },
    auth: {
      admin: {
        getUserById: (id: string) =>
          Promise.resolve({
            data: { user: { id, user_metadata: { full_name: NAMES_OF_USER[id] ?? null } } },
            error: null,
          }),
      },
    },
  };
}

function ctxOfPerson(resolve: Resolve): McpContext {
  return {
    ...doCtx(resolve, "manager"),
    actor: { type: "user", id: ANA, role: "manager" },
  } as McpContext;
}

function doCtx(resolve: Resolve, role: McpContext["role"] = "agent"): McpContext {
  return {
    organizationId: ORG,
    role,
    actor: { type: "ai_agent", id: "run_1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: doSupabase(resolve) as any,
  } as McpContext;
}

describe("the six capacities actually reach the aggregator", () => {
  const SIX = [
    crmListAvailableAttendants,
    crmListHumanCases,
    crmGetHumanCase,
    crmAddCaseNote,
    crmCloseHumanCase,
    crmResumeAiAttendance,
  ];

  it("each handler has the corresponding declaration in the catalog", async () => {
    const { allTools } = await import("@/lib/mcp/tools");
    const namesOfHandler = new Set(allTools.map((t) => t.name));
    const namesOfCatalog = new Set(TOOL_CATALOG.map((t) => t.name));

    for (const tool of SIX) {
      expect(namesOfHandler.has(tool.name), `${tool.name} fora do agregador de handlers`).toBe(true);
      expect(namesOfCatalog.has(tool.name), `${tool.name} fora do catálogo`).toBe(true);
    }
  });

  it("they all come in the package to pass on to one person", () => {
    for (const tool of SIX) {
      const entry = TOOL_CATALOG.find((t) => t.name === tool.name);
      expect(entry?.pacotes, `${tool.name} sem o pacote escalar`).toContain("escalar");
    }
  });

  it("only returning the service is critical — the others don't call for ceremonies for nothing", () => {
    const critical = SIX.map((t) => TOOL_CATALOG.find((c) => c.name === t.name))
      .filter((c) => c?.risco === "critico")
      .map((c) => c!.name)
      .sort();
    expect(critical).toEqual(["crm_close_human_case", "crm_resume_ai_attendance"]);
  });
});

describe("crm_list_available_attendants", () => {

  const team: Resolve = (q) => {
    if (q.tabela === "user_organizations") {
      return {
        data: [
          { user_id: ANA, role: "agent" },
          { user_id: BRUNO, role: "agent" },
          { user_id: "viewer-1", role: "viewer" },
        ],
      };
    }
    if (q.tabela === "attendant_availability") {
      return {
        data: [
          { user_id: ANA, is_available: true, capacity: 5, schedule: {}, last_heartbeat_at: null, updated_at: null },
          { user_id: BRUNO, is_available: true, capacity: 5, schedule: {}, last_heartbeat_at: null, updated_at: null },
        ],
      };
    }
    if (q.tabela === "conversations") {
      return {
        data: [
          { assigned_to_user_id: ANA },
          { assigned_to_user_id: ANA },
          ...Array.from({ length: 5 }, () => ({ assigned_to_user_id: BRUNO })),
        ],
      };
    }
    return { data: [] };
  };

  it("only those who can take over now: those who have no time off are left out", async () => {
    const response = (await crmListAvailableAttendants.handler(
      { only_available: true },
      doCtx(team),
    )) as { attendants: Array<{ user_id: string; current_load: number }>; available_count: number };

    expect(response.attendants.map((a) => a.user_id)).toEqual([ANA]);
    expect(response.attendants[0]?.current_load).toBe(2);
    expect(response.available_count).toBe(1);
  });

  it("viewer is not an attendant — does not enter the roster", async () => {
    const response = (await crmListAvailableAttendants.handler(
      { only_available: false },
      doCtx(team),
    )) as { attendants: Array<{ user_id: string }>; total_count: number };
    expect(response.attendants.map((a) => a.user_id).sort()).toEqual([ANA, BRUNO].sort());
    expect(response.total_count).toBe(2);
  });

  it("does not return email or phone number", async () => {
    const response = (await crmListAvailableAttendants.handler(
      { only_available: false },
      doCtx(team),
    )) as { attendants: Array<Record<string, unknown>> };
    for (const a of response.attendants) {
      expect(Object.keys(a)).not.toContain("email");
      expect(Object.keys(a)).not.toContain("phone");
    }
  });

  it("each line has `nome` — the routing rule is written by person, not by UUID (#1539)", async () => {
    const response = (await crmListAvailableAttendants.handler(
      { only_available: false },
      doCtx(team),
    )) as { attendants: Array<{ user_id: string; nome: string | null }> };

    const byId = new Map(response.attendants.map((a) => [a.user_id, a.nome]));
    expect(byId.get(ANA)).toBe("Ana Souza");
    expect(byId.get(BRUNO)).toBe("Bruno Lima");

    for (const a of response.attendants) {
      expect(Object.keys(a)).not.toContain("email");
    }
  });

  it("no one available: the answer SAYS this, instead of returning empty list changes", async () => {


    const withoutNobody: Resolve = (q) =>
      q.tabela === "user_organizations" ? { data: [{ user_id: ANA, role: "agent" }] } : { data: [] };
    const response = (await crmListAvailableAttendants.handler(
      { only_available: true },
      doCtx(withoutNobody),
    )) as { available_count: number; next_action: string };
    expect(response.available_count).toBe(0);
    expect(response.next_action).toMatch(/Nobody can take over now\./);
  });
});

function supabaseThatRecordsIn(resolve: Resolve) {
  const ins: Array<[string, unknown]> = [];
  const from = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      in: (column: string, values: unknown) => {
        ins.push([column, values]);
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => Promise.resolve(resolve({ tabela: table, terminal: "maybeSingle" })),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve(resolve({ tabela: table, terminal: "then" })).then(response),
    };
    return chain;
  };
  return { ins, supabase: { from } };
}


function withSupabase(supabase: unknown): McpContext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { ...doCtx(() => ({ data: [] })), supabase: supabase as any } as McpContext;
}

const CALLED_OPEN = {
  id: CALLED,
  title: "Desconto acima da alçada",
  summary: "Cliente quer 20%",
  blocker: "Alçada",
  status: "awaiting_human",
  opened_at: "2026-08-04T11:00:00Z",
  source: "agent",
  closed_at: null,
  conversation_id: CONV,
  conversations: { contacts: { name: "Fulano", phone_number: "+5531999" } },
};

describe("crm_list_human_cases", () => {
  it("flattens the contact and returns the total number of opens", async () => {
    const response = (await crmListHumanCases.handler(
      { state: "abertos", limit: 20 },
      doCtx((q) => (q.tabela === "agent_cases" ? { data: [CALLED_OPEN], count: 3 } : { data: [] })),
    )) as { cases: Array<{ contact_name: string | null; status: string }>; open_count: number };

    expect(response.cases).toHaveLength(1);
    expect(response.cases[0]?.contact_name).toBe("Fulano");
    expect(response.cases[0]?.status).toBe("awaiting_human");
    expect(response.open_count).toBe(3);
  });

  it("the agent does NOT lose range: the reading is not cut off by conversation", async () => {
    const { ins, supabase } = supabaseThatRecordsIn((q) =>
      q.tabela === "agent_cases" ? { data: [CALLED_OPEN], count: 3 } : { data: [] },
    );

    await crmListHumanCases.handler({ state: "abertos", limit: 20 }, withSupabase(supabase));



    expect(ins.map(([column]) => column)).toContain("status");
    expect(ins.map(([column]) => column)).not.toContain("conversation_id");
  });
});

describe("crm_get_human_case", () => {
  const withTimeline: Resolve = (q) => {
    if (q.tabela === "agent_cases") {
      return q.terminal === "maybeSingle" ? { data: CALLED_OPEN } : { data: [CALLED_OPEN] };
    }
    if (q.tabela === "agent_case_events") {
      return {
        data: [
          {
            id: "ev-1",
            case_id: CALLED,
            kind: "human_replied",
            actor_kind: "human",
            actor_user_id: ANA,
            human_action: "resolved",
            body: "Aprovei 15% de desconto.",
            created_at: "2026-08-04T12:00:00Z",
          },
        ],
      };
    }
    return { data: [] };
  };

  it("returns the timeline AND the continuity summary — not just the raw record", async () => {
    const response = (await crmGetHumanCase.handler({ case_id: CALLED }, doCtx(withTimeline))) as {
      events: unknown[];
      human_continuity: { had_human_attendance: boolean; summary: string };
    };
    expect(response.events).toHaveLength(1);
    expect(response.human_continuity.had_human_attendance).toBe(true);


    expect(response.human_continuity.summary).toContain("Aprovei 15% de desconto.");
  });

  it("called from another organization is not found", async () => {
    await expect(
      crmGetHumanCase.handler({ case_id: CALLED }, doCtx(() => ({ data: null }))),
    ).rejects.toThrow(/case_not_found/);
  });
});

describe("crm_add_case_note", () => {
  it("registers as an agent — never pretends to be a person", async () => {
    queriesInPool.length = 0;
    rowsAffected = 1;
    const response = (await crmAddCaseNote.handler(
      { case_id: CALLED, note: "O cliente respondeu que aceita 12%." },
      doCtx(() => ({ data: null })),
    )) as { recorded: boolean };

    expect(response.recorded).toBe(true);
    const sql = queriesInPool.at(-1)!.sql;
    expect(sql).toContain("'agent_noted'");
    expect(sql).toContain("'agent'");
    expect(sql).not.toContain("human_replied");
    expect(queriesInPool.at(-1)!.params).toContain("O cliente respondeu que aceita 12%.");
  });

  it("called already closed refuses instead of pretending to register", async () => {
    rowsAffected = 0;
    await expect(
      crmAddCaseNote.handler(
        { case_id: CALLED, note: "tarde demais" },
        doCtx(() => ({ data: null })),
      ),
    ).rejects.toThrow(/case_not_open/);
    rowsAffected = 1;
  });

  it("empty note is rejected by the schema", () => {
    expect(crmAddCaseNote.inputSchema.note.safeParse("   ").success).toBe(false);
  });
});

describe("crm_close_human_case", () => {
  it("outcome becomes the right state and the event takes the text", async () => {
    queriesInPool.length = 0;
    rowsAffected = 1;
    const response = (await crmCloseHumanCase.handler(
      { case_id: CALLED, outcome: "resolvido", note: "Desconto aprovado e comunicado." },
      doCtx(() => ({ data: null })),
    )) as { status: string; outcome: string };

    expect(response).toMatchObject({ status: "resolved", outcome: "resolvido" });
    expect(queriesInPool.at(-1)!.params).toContain("resolved");
    expect(queriesInPool.at(-1)!.params).toContain("Desconto aprovado e comunicado.");
  });

  it("'sem_necessidade' closes as cancelled, not as resolved", async () => {
    queriesInPool.length = 0;
    rowsAffected = 1;
    const response = (await crmCloseHumanCase.handler(
      { case_id: CALLED, outcome: "sem_necessidade", note: "O cliente desistiu." },
      doCtx(() => ({ data: null })),
    )) as { status: string };
    expect(response.status).toBe("cancelled");
    expect(queriesInPool.at(-1)!.params).toContain("cancelled");
  });

  it("call already closed refuses", async () => {
    rowsAffected = 0;
    await expect(
      crmCloseHumanCase.handler(
        { case_id: CALLED, outcome: "resolvido", note: "de novo" },
        doCtx(() => ({ data: null })),
      ),
    ).rejects.toThrow(/case_not_open/);
    rowsAffected = 1;
  });
});

describe("crm_resume_ai_attendance", () => {
  it("returns the service WITH the context of what the person did", async () => {
    const resolve: Resolve = (q) => {
      if (q.tabela === "conversations" && q.terminal === "maybeSingle") {
        return {
          data: {
            id: CONV,
            contact_id: null,
            status: "claimed",
            assigned_to_user_id: null,
            assignee_kind: null,
            bot_silenced_until: "infinity",
          },
        };
      }
      if (q.tabela === "agent_cases") return { data: [CALLED_OPEN] };
      if (q.tabela === "agent_case_events") {
        return {
          data: [
            {
              case_id: CALLED,
              human_action: "need_lead_info",
              body: "Pedir o CNPJ para emitir a nota.",
              created_at: "2026-08-04T12:00:00Z",
            },
          ],
        };
      }
      return { data: [] };
    };

    const response = (await crmResumeAiAttendance.handler(
      { conversation_id: CONV },
      ctxOfPerson(resolve),
    )) as {
      resumed: boolean;
      human_continuity: { summary: string; pending_with_customer: string | null };
    };

    expect(response.resumed).toBe(true);
    expect(response.human_continuity.summary).toContain("Pedir o CNPJ para emitir a nota.");
    expect(response.human_continuity.pending_with_customer).toBe("Pedir o CNPJ para emitir a nota.");
  });

  it("conversation from another organization is not found", async () => {
    await expect(
      crmResumeAiAttendance.handler({ conversation_id: CONV }, ctxOfPerson(() => ({ data: null }))),
    ).rejects.toThrow(/conversation_not_found/);
  });

  it("the AGENT does not undo the passage itself — hard rule 2, stated in the handler", async () => {


    await expect(
      crmResumeAiAttendance.handler({ conversation_id: CONV }, doCtx(() => ({ data: null }))),
    ).rejects.toThrow(/resume_requires_person/);
  });

  it("is achievable per role — the rule is the actor, not the ranking", () => {
    expect(crmResumeAiAttendance.requiresRole).toBe("agent");
    expect(crmResumeAiAttendance.requiresScope).toBe("mcp:write");
  });
});
