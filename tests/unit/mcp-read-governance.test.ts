import { describe, expect, it, vi } from "vitest";



vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  isServiceRoleConfigured: () => false,
}));

import {
  crmListConversations,
  crmGetConversation,
} from "@/lib/mcp/tools/conversations";
import { crmListLeads, crmGetLead } from "@/lib/mcp/tools/leads";
import type { McpContext } from "@/lib/mcp/types";
import { conversationControl } from "@/lib/inbox/command-of-the-conversation";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const USER_B = "33333333-3333-4333-8333-333333333333";
const STAGE_1 = "55555555-5555-4555-8555-555555555551";

const USER_NAMES: Record<string, string> = { [USER]: "Alice", [USER_B]: "Bob" };

const USER_OUT = "44444444-4444-4444-8444-444444444444";
const NAMES_IN_INSTALLATION: Record<string, string> = { ...USER_NAMES, [USER_OUT]: "Carol" };
const MEMBERS_OF_ORG = [USER, USER_B];


const CONV_OLD = "aaaaaaaa-0000-4000-8000-000000000001";
const CONV_MID = "aaaaaaaa-0000-4000-8000-000000000002";
const CONV_NEW = "aaaaaaaa-0000-4000-8000-000000000003";
const now = Date.now();
const QUEUE_ROWS = [
  {
    id: CONV_NEW,
    awaiting_since: new Date(now - 2 * 60_000).toISOString(),
    last_inbound_at: new Date(now - 2 * 60_000).toISOString(),
  },
  {
    id: CONV_OLD,
    awaiting_since: new Date(now - 30 * 60_000).toISOString(),
    last_inbound_at: new Date(now).toISOString(),
  },
  {
    id: CONV_MID,
    awaiting_since: new Date(now - 10 * 60_000).toISOString(),
    last_inbound_at: new Date(now - 10 * 60_000).toISOString(),
  },
];


function inboxOrder(rows: Array<{ id: string; awaiting_since: string }>): string[] {
  return [...rows]
    .sort(
      (a, b) =>
        a.awaiting_since.localeCompare(b.awaiting_since) || a.id.localeCompare(b.id),
    )
    .map((r) => r.id);
}

interface Q {
  table: string;
  select: string | null;
  terminal: "maybeSingle" | "then";
}
type Resolve = (q: Q) => { data?: unknown; error?: unknown };

function makeSupabase(resolve: Resolve) {
  const from = (table: string) => {
    const q: Q = { table, select: null, terminal: "then" };
    let orgFiltered: unknown = null;

    const links = () => ({
      data: orgFiltered === ORG ? MEMBERS_OF_ORG.map((user_id) => ({ user_id })) : [],
      error: null,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (cols: string) => {
        q.select = cols;
        return chain;
      },
      eq: (col: string, v: unknown) => {
        if (col === "organization_id") orgFiltered = v;
        return chain;
      },
      is: () => chain,
      in: () => chain,
      not: () => chain,
      or: () => chain,
      contains: () => chain,
      ilike: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: () => Promise.resolve(resolve({ ...q, terminal: "maybeSingle" })),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve(
          table === "user_organizations" ? links() : resolve({ ...q, terminal: "then" }),
        ).then(response),
    };
    return chain;
  };
  return {
    from,


    rpc: (functionValue: string, args: { p_org: string; p_ids: string[] }) => {
      if (functionValue !== "fn_nomes_dos_membros") {
        return Promise.resolve({ data: null, error: { message: "rpc inesperado" } });
      }
      const ofOrg = args.p_org === ORG ? MEMBERS_OF_ORG : [];
      return Promise.resolve({
        data: args.p_ids
          .filter((id) => ofOrg.includes(id))
          .map((id) => ({ user_id: id, full_name: NAMES_IN_INSTALLATION[id] ?? null, email: null })),
        error: null,
      });
    },
  };
}

function makeCtx(resolve: Resolve): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "run_1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: makeSupabase(resolve) as any,
  } as McpContext;
}


function convRow(over: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: over.id,
    organization_id: ORG,
    contact_id: "c0000000-0000-4000-8000-000000000001",
    channel_session_id: "s0000000-0000-4000-8000-000000000001",
    channel: "whatsapp",
    status: "open",
    status_changed_at: new Date(now).toISOString(),
    assigned_to_user_id: null,
    assignee_kind: null,
    assigned_at: null,
    last_inbound_at: new Date(now).toISOString(),
    last_outbound_at: null,
    last_message_at: new Date(now).toISOString(),
    last_message_preview: "oi",
    unread_count_for_assignee: 0,
    is_group: false,
    group_chat_id: null,
    tags: [],
    metadata: {},
    created_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
    ...over,
  };
  return {
    ...base,
    comando_da_conversa: conversationControl(
      {
        status: String(base.status),
        assigned_to_user_id: (base.assigned_to_user_id as string | null) ?? null,
        bot_silenced_until: (base.bot_silenced_until as string | null) ?? null,
        force_human: false,
        is_blocked: false,
        automaticoDaOrg: true,
      },
      new Date(now),
    ).comando.quem,
  };
}


function convResolve(single: Record<string, unknown> | null): Resolve {
  return (q) => {
    if (q.table === "conversations" && q.select === "id") {
      const inQueue = single === null || single.comando_da_conversa === "aguardando";
      const ordered = inboxOrder(QUEUE_ROWS)
        .filter((id) => inQueue || id !== single?.id)
        .map((id) => ({ id }));
      return { data: ordered, error: null };
    }
    if (q.table === "conversations" && q.terminal === "maybeSingle") {
      return { data: single, error: null };
    }
    return { data: single ? [single] : [], error: null };
  };
}

describe("crm_get_conversation — governance + shape", () => {
  it("ASSIGNED (user): assignee_kind='user', name of the attendant, without queue_position", async () => {
    const row = convRow({
      id: CONV_OLD,
      status: "claimed",
      assigned_to_user_id: USER,
      assignee_kind: "user",
      assigned_at: new Date(now).toISOString(),
      tags: ["prioridade"],
    });
    const response = (await crmGetConversation.handler(
      { conversation_id: CONV_OLD },
      makeCtx(convResolve(row)),
    )) as Record<string, unknown>;

    expect(response.assignee_kind).toBe("user");
    expect(response.assigned_to_user_id).toBe(USER);
    expect(response.assigned_to_user_name).toBe("Alice");
    expect(response.tags).toEqual(["prioridade"]);
    expect(response.queue_position).toBeNull();

    expect(response.id).toBe(CONV_OLD);
    expect(response.status).toBe("claimed");
    expect(response.contact_id).toBeDefined();
    expect(response.channel).toBe("whatsapp");
  });

  it("the attendant's name only appears for members of the token organization", async () => {
    const row = convRow({
      id: CONV_OLD,
      status: "claimed",
      assigned_to_user_id: USER_OUT,
      assignee_kind: "user",
      assigned_at: new Date(now).toISOString(),
    });
    const response = (await crmGetConversation.handler(
      { conversation_id: CONV_OLD },
      makeCtx(convResolve(row)),
    )) as Record<string, unknown>;

    expect(response.assigned_to_user_id).toBe(USER_OUT);
    expect(response.assigned_to_user_name).toBeNull();
  });

  it("IN QUEUE: assignee_kind=null, no name, queue_position filled", async () => {
    const row = convRow({
      id: CONV_MID,
      status: "open",
      assigned_to_user_id: null,
      bot_silenced_until: "infinity",
    });
    const response = (await crmGetConversation.handler(
      { conversation_id: CONV_MID },
      makeCtx(convResolve(row)),
    )) as Record<string, unknown>;

    expect(response.assignee_kind).toBeNull();
    expect(response.assigned_to_user_id).toBeNull();
    expect(response.assigned_to_user_name).toBeNull();

    expect(response.queue_position).toBe(inboxOrder(QUEUE_ROWS).indexOf(CONV_MID) + 1);
    expect(response.queue_position).toBe(2);
  });

  it("AI ANSWERING: assignee_kind='ai', no name, no queue_position", async () => {
    const row = convRow({
      id: CONV_NEW,
      status: "ai_handling",
      assigned_to_user_id: null,
      assignee_kind: "ai",
    });
    const response = (await crmGetConversation.handler(
      { conversation_id: CONV_NEW },
      makeCtx(convResolve(row)),
    )) as Record<string, unknown>;

    expect(response.assignee_kind).toBe("ai");
    expect(response.assigned_to_user_name).toBeNull();
    expect(response.queue_position).toBeNull();


    const keys = Object.keys(response);
    expect(keys).not.toContain("email");
    expect(keys).not.toContain("phone");
    expect(keys).not.toContain("user_metadata");
  });
});

describe("crm_list_conversations — coherence queue_position ↔ inbox", () => {
  it("the 3 conversations in the queue receive the inbox order position (awaiting_since ASC, id ASC)", async () => {

    const rows = QUEUE_ROWS.map((r) =>
      convRow({ id: r.id, status: "open", assigned_to_user_id: null, last_inbound_at: r.last_inbound_at }),
    );
    const resolve: Resolve = (q) => {
      if (q.table === "conversations" && q.select === "id") {
        return { data: inboxOrder(QUEUE_ROWS).map((id) => ({ id })), error: null };
      }
      return { data: rows, error: null };
    };
    const response = (await crmListConversations.handler(
      { limit: 10 } as Parameters<typeof crmListConversations.handler>[0],
      makeCtx(resolve),
    )) as { conversations: Array<Record<string, unknown>> };

    const postById = new Map(response.conversations.map((c) => [c.id as string, c.queue_position]));
    const expectedOrder = inboxOrder(QUEUE_ROWS);


    for (let i = 0; i < expectedOrder.length; i++) {
      expect(postById.get(expectedOrder[i]!)).toBe(i + 1);
    }

    expect(postById.get(CONV_OLD)).toBe(1);
    expect(postById.get(CONV_NEW)).toBe(3);
  });

  it("additive shape: ancient fields preserved, new gifts", async () => {
    const rows = [convRow({ id: CONV_OLD, status: "claimed", assigned_to_user_id: USER_B, assignee_kind: "user", tags: ["x"] })];
    const response = (await crmListConversations.handler(
      { limit: 10 } as Parameters<typeof crmListConversations.handler>[0],
      makeCtx((q) =>
        q.select === "id" ? { data: [], error: null } : { data: rows, error: null },
      ),
    )) as { conversations: Array<Record<string, unknown>> };
    const c = response.conversations[0]!;

    for (const k of ["id", "contact_id", "channel", "status", "assigned_to_user_id", "last_message_preview", "last_message_at", "unread_count", "is_group"]) {
      expect(c).toHaveProperty(k);
    }

    expect(c.assignee_kind).toBe("user");
    expect(c.assigned_to_user_name).toBe("Bob");
    expect(c.tags).toEqual(["x"]);
    expect(c).toHaveProperty("queue_position");
  });
});

function leadRow(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "d0000000-0000-4000-8000-000000000001",
    organization_id: ORG,
    pipeline_id: "e0000000-0000-4000-8000-000000000001",
    stage_id: STAGE_1,
    title: "Pedido #1",
    status: "open",
    owner_user_id: null,
    tags: [],
    value_cents: null,
    currency: "BRL",
    position_in_stage: 1000,
    created_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
    ...over,
  };
}

function leadResolve(rows: Array<Record<string, unknown>>): Resolve {
  return (q) => {
    if (q.table === "crm_stages") {
      return { data: [{ id: STAGE_1, name: "Qualificação" }], error: null };
    }
    if (q.table === "crm_leads" && q.terminal === "maybeSingle") {
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  };
}

describe("crm_get_lead / crm_list_leads — governance + shape", () => {
  it("get: with owner ⇒ owner_user_name + stage{id,name} + tags; old shape intact", async () => {
    const row = leadRow({ owner_user_id: USER, tags: ["vip", "recorrente"] });
    const response = (await crmGetLead.handler(
      { lead_id: row.id as string },
      makeCtx(leadResolve([row])),
    )) as { lead: Record<string, unknown> };

    expect(response.lead.owner_user_id).toBe(USER);
    expect(response.lead.owner_user_name).toBe("Alice");
    expect(response.lead.stage).toEqual({ id: STAGE_1, name: "Qualificação" });
    expect(response.lead.tags).toEqual(["vip", "recorrente"]);

    expect(response.lead.stage_id).toBe(STAGE_1);
    expect(response.lead.status).toBe("open");
    expect(response.lead.pipeline_id).toBeDefined();
    expect(response.lead.title).toBe("Pedido #1");
  });

  it("list: no owner (queue) ⇒ owner_user_name=null, stage still resolved", async () => {
    const row = leadRow({ owner_user_id: null, tags: [] });
    const response = (await crmListLeads.handler(
      { limit: 20 } as Parameters<typeof crmListLeads.handler>[0],
      makeCtx(leadResolve([row])),
    )) as { leads: Array<Record<string, unknown>> };

    const lead = response.leads[0]!;
    expect(lead.owner_user_id).toBeNull();
    expect(lead.owner_user_name).toBeNull();
    expect(lead.stage).toEqual({ id: STAGE_1, name: "Qualificação" });

    const keys = Object.keys(lead);
    expect(keys).not.toContain("owner_email");
    expect(keys).not.toContain("owner_phone");
  });
});
