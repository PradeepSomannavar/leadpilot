import { describe, it, expect, vi } from "vitest";

import { duplicateAgentWithVersion } from "./duplicate";
import { agentMcpCreateSchema } from "./validation";



const moduleValue = vi.hoisted(() => ({ loginCodex: false }));
vi.mock("@/lib/installation/modules", () => ({
  isModuleEnabled: vi.fn(async () => moduleValue.loginCodex),
}));

const ORG = "org-1";
const ACTOR = "user-1";

const MCP_AGENT = {
  id: "agent-1",
  organization_id: ORG,
  name: "Suporte",
  description: "desc",
  model: "claude-sonnet-4-6",
  system_prompt: "prompt do agente",
  kind: "mcp_agent",
  priority: 10,
  config: {},
  guardrails: null,
  active_kb_version_id: null,
};

const PUBLISHED_VERSION = {
  id: "version-1",
  organization_id: ORG,
  agent_id: "agent-1",
  version_number: 7,
  system_prompt: "prompt da versao",
  provider: "anthropic",
  model: "claude-sonnet-4-6",
  credential_id: "cred-1",
  tool_ids: ["crm_get_lead", "crm_move_lead_stage", "crm_request_human_handoff"],
  trigger_config: { events: ["message"] },
  channel_session_id: "chan-1",
  max_steps: 12,
  token_budget: 60000,
  cost_budget_cents: 80,
  history_message_window: 30,
  history_token_window: 10000,
  handoff_keywords: ["talk to a human", "atendente"],
  handoff_tool_enabled: true,
  cases_enabled: true,
  split_messages: true,
  split_max_chars: 240,
  followup: { enabled: true, flow_pointer_ids: ["pointer-1"], callback_enabled: false },
  status: "published",
  published_at: "2026-07-31T00:00:00Z",
  superseded_at: null,
  created_at: "2026-07-01T00:00:00Z",
  created_by: "someone",
};

function makeDb(opts: {
  agent: unknown;
  draft?: unknown;
  published?: unknown;

  nomes?: Record<string, string[]>;
}) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const names = opts.nomes ?? {};

  function builder(table: string) {
    const state: Record<string, unknown> = {};
    let namesOnly = false;
    const api: Record<string, unknown> = {
      select: (cols?: string) => {
        namesOnly = cols === "name";
        return api;
      },
      eq: (col: string, val: unknown) => {
        state[col] = val;
        return api;
      },
      order: () => api,
      limit: () => api,
      update: () => api,
      insert: (row: Record<string, unknown>) => {
        inserts.push({ table, row });
        if (table === "ai_agents") {
          const fromOrg = (names[String(row.organization_id)] ??= []);
          const name = String(row.name);
          // `unique (organization_id, name)`, simulado.
          if (fromOrg.includes(name)) {
            return {
              select: () => ({
                single: async () => ({
                  data: null,
                  error: {
                    code: "23505",
                    message:
                      'duplicate key value violates unique constraint "ai_agents_name_unique"',
                  },
                }),
              }),
            };
          }
          fromOrg.push(name);
        }
        const id = table === "ai_agents" ? "novo-agente" : "nova-versao";
        return {
          select: () => ({ single: async () => ({ data: { ...row, id }, error: null }) }),
        };
      },
      maybeSingle: async () => {
        if (table === "ai_agents") return { data: opts.agent, error: null };
        if (state.status === "draft") return { data: opts.draft ?? null, error: null };
        if (state.status === "published") return { data: opts.published ?? null, error: null };
        return { data: null, error: null };
      },

      then: (resolve: (v: unknown) => unknown) =>
        resolve({
          data: namesOnly
            ? (state.organization_id === undefined
                ? Object.values(names).flat()
                : (names[String(state.organization_id)] ?? [])
              ).map((name) => ({ name }))
            : [],
          error: null,
        }),
    };
    return api;
  }

  return { db: { from: (t: string) => builder(t) } as never, inserts };
}

describe("duplicateAgentWithVersion", () => {
  it("mcp_agent: copies the whole version, not just the shell", async () => {
    const { db, inserts } = makeDb({ agent: MCP_AGENT, published: PUBLISHED_VERSION });

    const res = await duplicateAgentWithVersion(db, {
      orgId: ORG,
      agentId: "agent-1",
      actorUserId: ACTOR,
      requireVersion: false,
    });

    expect(res.ok).toBe(true);
    const version = inserts.find((i) => i.table === "ai_agent_versions");
    expect(version, "a versão precisa ser inserida — sem ela a cópia é uma casca").toBeDefined();


    expect(version!.row.tool_ids).toEqual(PUBLISHED_VERSION.tool_ids);
    expect(version!.row.handoff_keywords).toEqual(PUBLISHED_VERSION.handoff_keywords);
    expect(version!.row.cases_enabled).toBe(true);
    expect(version!.row.split_messages).toBe(true);
    expect(version!.row.split_max_chars).toBe(240);
    expect(version!.row.followup).toEqual(PUBLISHED_VERSION.followup);
    expect((version!.row.followup as { callback_enabled: boolean }).callback_enabled).toBe(false);
    expect(version!.row.credential_id).toBe("cred-1");
    expect(version!.row.channel_session_id).toBe("chan-1");
    expect(version!.row.system_prompt).toBe("prompt da versao");
  });

  it("the copy starts as draft v1 and offline", async () => {
    const { db, inserts } = makeDb({ agent: MCP_AGENT, published: PUBLISHED_VERSION });
    await duplicateAgentWithVersion(db, {
      orgId: ORG,
      agentId: "agent-1",
      actorUserId: ACTOR,
      requireVersion: false,
    });

    const version = inserts.find((i) => i.table === "ai_agent_versions")!;
    expect(version.row.status).toBe("draft");
    expect(version.row.version_number).toBe(1);
    // published_at/superseded_at da origem não podem vazar para a cópia
    expect(version.row.published_at).toBeUndefined();
    expect(version.row.superseded_at).toBeUndefined();

    const agent = inserts.find((i) => i.table === "ai_agents")!;
    expect(agent.row.published_version_id).toBeUndefined();
    expect(agent.row.is_default).toBe(false);
    expect(agent.row.name).toBe("Suporte (cópia)");
  });

  it("prefers the latest draft over published", async () => {
    const draft = {
      ...PUBLISHED_VERSION,
      id: "version-2",
      status: "draft",
      system_prompt: "rascunho novo",
    };
    const { db, inserts } = makeDb({ agent: MCP_AGENT, draft, published: PUBLISHED_VERSION });

    await duplicateAgentWithVersion(db, {
      orgId: ORG,
      agentId: "agent-1",
      actorUserId: ACTOR,
      requireVersion: false,
    });

    const version = inserts.find((i) => i.table === "ai_agent_versions")!;
    expect(version.row.system_prompt).toBe("rascunho novo");
  });

  it("a legacy unversioned rag_bot becomes mcp_agent + v1 draft, not a shell", async () => {
    const ragBot = { ...MCP_AGENT, kind: "rag_bot" };
    const { db, inserts } = makeDb({ agent: ragBot });

    const res = await duplicateAgentWithVersion(db, {
      orgId: ORG,
      agentId: "agent-1",
      actorUserId: ACTOR,
      requireVersion: false,
    });

    expect(res.ok).toBe(true);

    const agent = inserts.find((i) => i.table === "ai_agents")!;
    expect(agent.row.kind).toBe("mcp_agent");

    const version = inserts.find((i) => i.table === "ai_agent_versions");
    expect(
      version,
      "sem a v1 a cópia é a casca que este módulo existe para não produzir",
    ).toBeDefined();
    expect(version!.row.status).toBe("draft");
    expect(version!.row.version_number).toBe(1);


    expect(version!.row.provider).toBe("anthropic");
    expect(version!.row.model).toBe("claude-sonnet-4-6");
    expect(version!.row.credential_id).toBeNull();
    expect(version!.row.channel_session_id).toBeNull();
    expect(version!.row.system_prompt).toBe("prompt do agente");

    if (!res.ok) throw new Error(`duplicacao falhou: ${res.message ?? res.error}`);
    expect(res.sourceVersionId).toBeNull();
  });

  it("a legacy rag_bot with a prompt rejected by v1 is rejected without writing or throwing", async () => {


    const ragBot = { ...MCP_AGENT, kind: "rag_bot", system_prompt: "curto" };
    const { db, inserts } = makeDb({ agent: ragBot });

    const res = await duplicateAgentWithVersion(db, {
      orgId: ORG,
      agentId: "agent-1",
      actorUserId: ACTOR,
      requireVersion: false,
    });

    expect(res).toMatchObject({ ok: false, error: "agent_insert_failed" });
    expect(inserts).toHaveLength(0);
  });

  it("API route: an unversioned mcp_agent is a conflict, not a shell", async () => {
    const { db } = makeDb({ agent: MCP_AGENT });

    const res = await duplicateAgentWithVersion(db, {
      orgId: ORG,
      agentId: "agent-1",
      actorUserId: ACTOR,
      requireVersion: true,
    });

    expect(res).toEqual({ ok: false, error: "no_version_to_duplicate" });
  });
});

describe("duplicating with a ChatGPT subscription as the origin (#2458)", () => {
  const SUBSCRIPTION_ORIGIN = {
    ...PUBLISHED_VERSION,
    provider: "openai-assinatura",
    model: "gpt-5.5",
  };
  const request = { orgId: ORG, agentId: "agent-1", actorUserId: ACTOR, requireVersion: true };

  it("module off: refuses with the module message and does not even write the agent", async () => {
    moduleValue.loginCodex = false;
    const { db, inserts } = makeDb({ agent: MCP_AGENT, published: SUBSCRIPTION_ORIGIN });
    const res = await duplicateAgentWithVersion(db, request);
    expect(res).toEqual({
      ok: false,
      error: "provedor_desligado",
      message: expect.stringMatching(/assinatura do ChatGPT está desligada/),
    });
    expect(inserts).toEqual([]);
  });

  it("module on: copies the subscription like any other provider", async () => {
    moduleValue.loginCodex = true;
    const { db, inserts } = makeDb({ agent: MCP_AGENT, published: SUBSCRIPTION_ORIGIN });
    const res = await duplicateAgentWithVersion(db, request);
    expect(res.ok).toBe(true);
    expect(inserts.find((i) => i.table === "ai_agent_versions")!.row.provider).toBe(
      "openai-assinatura",
    );
    moduleValue.loginCodex = false;
  });
});

describe("duplicating the same agent more than once (#3978)", () => {
  const request = { orgId: ORG, agentId: "agent-1", actorUserId: ACTOR, requireVersion: true };

  function insertedName(inserts: Array<{ table: string; row: Record<string, unknown> }>): string {
    const agent = inserts.filter((i) => i.table === "ai_agents").at(-1);
    if (!agent) throw new Error("nenhum insert em ai_agents");
    return String(agent.row.name);
  }

  it("(copy), (copy 2), (copy 3) — the original name never returns", async () => {
    const { db, inserts } = makeDb({
      agent: MCP_AGENT,
      published: PUBLISHED_VERSION,

      nomes: { [ORG]: ["Suporte"] },
    });

    const names: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const res = await duplicateAgentWithVersion(db, request);
      expect(res.ok, `duplicação ${i} recusada: ${res.ok ? "" : (res.message ?? res.error)}`).toBe(
        true,
      );
      names.push(insertedName(inserts));
    }

    expect(names).toEqual(["Suporte (cópia)", "Suporte (cópia 2)", "Suporte (cópia 3)"]);
    expect(names).not.toContain("Suporte");
  });

  it("does not skip a number: available (copy) with occupied (copy 2) yields (copy)", async () => {
    const { db, inserts } = makeDb({
      agent: MCP_AGENT,
      published: PUBLISHED_VERSION,
      nomes: { [ORG]: ["Suporte", "Suporte (cópia 2)"] },
    });

    const res = await duplicateAgentWithVersion(db, request);
    expect(res.ok).toBe(true);
    expect(insertedName(inserts)).toBe("Suporte (cópia)");
  });

  it("an existing copy continues the lineage: (copy) becomes (copy 2), not (copy) (copy)", async () => {
    const copy = { ...MCP_AGENT, name: "Suporte (cópia)" };
    const { db, inserts } = makeDb({
      agent: copy,
      published: PUBLISHED_VERSION,
      nomes: { [ORG]: ["Suporte", "Suporte (cópia)"] },
    });

    const res = await duplicateAgentWithVersion(db, request);
    expect(res.ok).toBe(true);
    expect(insertedName(inserts)).toBe("Suporte (cópia 2)");
  });

  it("schema cap of 120: the suffix consumes the end of the name while keeping it valid", async () => {
    const long = "z".repeat(120);
    const { db, inserts } = makeDb({
      agent: { ...MCP_AGENT, name: long },
      published: PUBLISHED_VERSION,
      nomes: { [ORG]: [long] },
    });

    const first = await duplicateAgentWithVersion(db, request);
    expect(first.ok).toBe(true);
    const name1 = insertedName(inserts);
    expect(name1.length).toBe(120);
    expect(name1.endsWith(" (cópia)")).toBe(true);

    expect(agentMcpCreateSchema.shape.name.safeParse(name1).success).toBe(true);

    const second = await duplicateAgentWithVersion(db, request);
    expect(second.ok).toBe(true);
    const name2 = insertedName(inserts);
    expect(name2).not.toBe(name1);
    expect(name2.endsWith(" (cópia 2)")).toBe(true);
    expect(name2.length).toBeLessThanOrEqual(120);
    expect(agentMcpCreateSchema.shape.name.safeParse(name2).success).toBe(true);
  });

  it("two SIMULTANEOUS duplications: the race loser tries the next name, not a 500", async () => {
    const { db, inserts } = makeDb({
      agent: MCP_AGENT,
      published: PUBLISHED_VERSION,
      nomes: { [ORG]: ["Suporte"] },
    });


    const [a, b] = await Promise.all([
      duplicateAgentWithVersion(db, request),
      duplicateAgentWithVersion(db, request),
    ]);

    expect(a.ok && b.ok, `${a.ok ? "" : a.message} ${b.ok ? "" : b.message}`).toBe(true);
    const storedValues = inserts.filter((i) => i.table === "ai_agents").map((i) => String(i.row.name));

    expect(storedValues).toEqual(["Suporte (cópia)", "Suporte (cópia)", "Suporte (cópia 2)"]);
  });

  it("another organization with the same name does not occupy this organization name", async () => {
    const OTHER = "org-2";
    const { db, inserts } = makeDb({
      agent: MCP_AGENT,
      published: PUBLISHED_VERSION,
      nomes: {

        [OTHER]: ["Suporte", "Suporte (cópia)", "Suporte (cópia 2)"],
        [ORG]: ["Suporte"],
      },
    });

    const res = await duplicateAgentWithVersion(db, request);
    expect(res.ok).toBe(true);

    expect(insertedName(inserts)).toBe("Suporte (cópia)");
  });
});
