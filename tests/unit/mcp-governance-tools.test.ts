import { describe, expect, it, vi } from "vitest";

import {
  crmAssignConversation,
  crmManageTags,
  crmGetQueueStatus,
} from "@/lib/mcp/tools/governance";
import { getQueueStatus } from "@/lib/routing/queue";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CONV = "44444444-4444-4444-8444-444444444444";
const USER = "11111111-1111-4111-8111-111111111111";
const USER_B = "33333333-3333-4333-8333-333333333333";

interface Query {
  table: string;
  select: string | null;
  count: boolean;
  terminal: "maybeSingle" | "then";
}
type Resolve = (q: Query) => { data?: unknown; count?: number; error?: unknown };

interface Captures {
  rpc: Array<{ fn: string; args: Record<string, unknown> }>;
  updates: Array<{ table: string; values: Record<string, unknown> }>;
  inserts: Array<{ table: string; values: Record<string, unknown> }>;
  rpcResult: { data: unknown; error: unknown };

  rpcResults?: Array<{ data: unknown; error: unknown }>;
}

function makeSupabase(resolve: Resolve, cap: Captures) {
  const from = (table: string) => {
    const q: Query = { table, select: null, count: false, terminal: "then" };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (cols: string, opts?: { head?: boolean }) => {
        q.select = cols;
        q.count = Boolean(opts?.head);
        return chain;
      },
      eq: () => chain,
      is: () => chain,
      in: () => chain,
      lte: () => chain,
      order: () => chain,
      limit: () => chain,
      update: (values: Record<string, unknown>) => {
        cap.updates.push({ table, values });
        return chain;
      },
      insert: (values: Record<string, unknown>) => {
        cap.inserts.push({ table, values });
        return Promise.resolve({ data: null, error: null });
      },
      maybeSingle: () => Promise.resolve(resolve({ ...q, terminal: "maybeSingle" })),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve(resolve({ ...q, terminal: "then" })).then(response),
    };
    return chain;
  };
  return {
    from,
    rpc: (fn: string, args: Record<string, unknown>) => {
      cap.rpc.push({ fn, args });
      const next = cap.rpcResults?.shift();
      return Promise.resolve(next ?? cap.rpcResult);
    },
  };
}

function makeCap(over: Partial<Captures> = {}): Captures {
  return {
    rpc: [],
    updates: [],
    inserts: [],
    rpcResult: { data: [{ id: CONV }], error: null },
    ...over,
  };
}

function makeCtx(resolve: Resolve, cap: Captures): McpContext {
  return {
    organizationId: ORG,
    role: "agent",
    actor: { type: "ai_agent", id: "run_1", role: "agent", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: makeSupabase(resolve, cap) as any,
  } as McpContext;
}

describe("crm_assign_conversation", () => {
  const convAssigned = (owner: string | null): Resolve => (q) =>
    q.table === "conversations" && q.terminal === "maybeSingle"
      ? { data: { id: CONV, organization_id: ORG, assigned_to_user_id: owner }, error: null }
      : { data: null, error: null };

  it("success: transfers and calls fn_conversation_assign (event in fn)", async () => {
    const cap = makeCap();
    const response = (await crmAssignConversation.handler(
      { conversation_id: CONV, to_user_id: USER, reason: "transfer" },
      makeCtx(convAssigned(null), cap),
    )) as { assigned: boolean; assigned_to_user_id: string | null; idempotent: boolean };

    expect(response.assigned).toBe(true);
    expect(response.idempotent).toBe(false);
    expect(response.assigned_to_user_id).toBe(USER);
    expect(cap.rpc).toEqual([
      {
        fn: "fn_conversation_assign",
        args: {
          p_organization_id: ORG,
          p_conversation_id: CONV,
          p_to_user_id: USER,
          p_reason: "transfer",
          p_expected_assignee: null,
          p_enforce_expected: true,
          p_source_job_id: null,
        },
      },
    ]);
  });

  it("within the shift, informs the originating job (this is what prevents the shift itself from being revoked)", async () => {
    const cap = makeCap();
    const ctx = makeCtx(convAssigned(null), cap);


    await crmAssignConversation.handler(
      { conversation_id: CONV, to_user_id: USER, reason: "transfer" },
      { ...ctx, sourceJobId: "job-do-turno" },
    );
    expect(cap.rpc[0]!.args.p_source_job_id).toBe("job-do-turno");
  });

  it("out of turn (MCP route, Inbox), does not inform origin: null", async () => {
    const cap = makeCap();
    await crmAssignConversation.handler(
      { conversation_id: CONV, to_user_id: USER, reason: "transfer" },
      makeCtx(convAssigned(null), cap),
    );
    expect(cap.rpc[0]!.args.p_source_job_id).toBeNull();
  });

  it("run: 2 identical assigns ⇒ optimistic lock leaves 1 event (2nd idempotent)", async () => {


    const raceResolve: Resolve = (q) => {
      if (q.table === "conversations" && q.terminal === "maybeSingle") {

        const owner = q.select === "assigned_to_user_id" ? USER : null;
        return { data: { id: CONV, organization_id: ORG, assigned_to_user_id: owner }, error: null };
      }
      return { data: null, error: null };
    };
    const input = { conversation_id: CONV, to_user_id: USER, reason: "transfer" as const };

    const capWin = makeCap({ rpcResults: [{ data: [{ id: CONV }], error: null }] });
    const first = (await crmAssignConversation.handler(input, makeCtx(raceResolve, capWin))) as {
      idempotent: boolean;
    };
    expect(first.idempotent).toBe(false);
    expect(capWin.rpc).toHaveLength(1);

    const capLose = makeCap({ rpcResults: [{ data: [], error: null }] });
    const second = (await crmAssignConversation.handler(input, makeCtx(raceResolve, capLose))) as {
      idempotent: boolean;
      assigned_to_user_id: string | null;
    };
    expect(second.idempotent).toBe(true);
    expect(second.assigned_to_user_id).toBe(USER);
  });

  it("idempotent: already with the target owner ⇒ does not duplicate event (without rpc)", async () => {
    const cap = makeCap();
    const response = (await crmAssignConversation.handler(
      { conversation_id: CONV, to_user_id: USER, reason: "transfer" },
      makeCtx(convAssigned(USER), cap),
    )) as { idempotent: boolean };

    expect(response.idempotent).toBe(true);
    expect(cap.rpc).toEqual([]);
  });

  it("cross-org denied: fn RAISE (guard INB-06a) ⇒ error", async () => {
    const cap = makeCap({ rpcResult: { data: null, error: { message: "destino não é membro" } } });
    await expect(
      crmAssignConversation.handler(
        { conversation_id: CONV, to_user_id: USER_B, reason: "transfer" },
        makeCtx(convAssigned(null), cap),
      ),
    ).rejects.toThrow(/membro/);
  });

  it("invalid input: to_user_id null with reason=transfer ⇒ ZodError", async () => {
    const cap = makeCap();
    await expect(
      crmAssignConversation.handler(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { conversation_id: CONV, to_user_id: null, reason: "transfer" } as any,
        makeCtx(convAssigned(null), cap),
      ),
    ).rejects.toThrow();
    expect(cap.rpc).toEqual([]);
  });

  it("conversation from another org (not found in filter) ⇒ error", async () => {
    const cap = makeCap();
    await expect(
      crmAssignConversation.handler(
        { conversation_id: CONV, to_user_id: USER, reason: "transfer" },
        makeCtx(() => ({ data: null, error: null }), cap),
      ),
    ).rejects.toThrow(/conversation_not_found/);
  });
});

describe("crm_manage_tags", () => {
  const withTags = (table: string, tags: string[] | null): Resolve => (q) =>
    q.terminal === "maybeSingle" && q.table === table
      ? { data: { id: CONV, tags }, error: null }
      : { data: null, error: null };

  it("add/remove normaliza (lowercase) e persiste; audit action por kind", async () => {
    const cap = makeCap();
    const response = (await crmManageTags.handler(
      { target_kind: "conversation", target_id: CONV, add: ["VIP"], remove: ["a"] },
      makeCtx(withTags("conversations", ["a", "b"]), cap),
    )) as { tags: string[] };

    expect(response.tags.sort()).toEqual(["b", "vip"]);
    expect(cap.updates).toContainEqual({ table: "conversations", values: { tags: ["b", "vip"] } });
  });

  it("contact: uses contacts table", async () => {
    const cap = makeCap();
    await crmManageTags.handler(
      { target_kind: "contact", target_id: CONV, add: ["novo"], remove: undefined },
      makeCtx(withTags("contacts", []), cap),
    );
    expect(cap.updates).toContainEqual({ table: "contacts", values: { tags: ["novo"] } });
  });

  it("contact: remove reaches the marker recorded in mixed case", async () => {
    const cap = makeCap();
    const response = (await crmManageTags.handler(
      { target_kind: "contact", target_id: CONV, add: undefined, remove: ["vip"] },
      makeCtx(withTags("contacts", ["VIP"]), cap),
    )) as { tags: string[] };

    expect(response.tags).toEqual([]);
    expect(cap.updates).toContainEqual({ table: "contacts", values: { tags: [] } });
  });

  it("tag > 40 chars rejected", async () => {
    const cap = makeCap();
    await expect(
      crmManageTags.handler(
        { target_kind: "conversation", target_id: CONV, add: ["x".repeat(41)], remove: undefined },
        makeCtx(withTags("conversations", []), cap),
      ),
    ).rejects.toThrow();
  });

  it("> 20 tags rejected", async () => {
    const cap = makeCap();
    const existing = Array.from({ length: 20 }, (_, i) => `t${i}`);
    await expect(
      crmManageTags.handler(
        { target_kind: "conversation", target_id: CONV, add: ["extra"], remove: undefined },
        makeCtx(withTags("conversations", existing), cap),
      ),
    ).rejects.toThrow();
  });

  it("non-existent target / cross-org ⇒ error", async () => {
    const cap = makeCap();
    await expect(
      crmManageTags.handler(
        { target_kind: "lead", target_id: CONV, add: ["x"], remove: undefined },
        makeCtx(() => ({ data: null, error: null }), cap),
      ),
    ).rejects.toThrow(/target_not_found/);
  });

  it("no add or remove ⇒ error", async () => {
    const cap = makeCap();
    await expect(
      crmManageTags.handler(
        { target_kind: "conversation", target_id: CONV, add: undefined, remove: undefined },
        makeCtx(withTags("conversations", []), cap),
      ),
    ).rejects.toThrow();
  });
});

describe("crm_manage_tags emits tag_added as screen", () => {
  const CONTACT = "55555555-5555-4555-8555-555555555555";
  const emitidos = (cap: Captures) =>
    cap.rpc.filter((c) => c.fn === "emit_event").map((c) => c.args);
  const rowLocal = (table: string, row: Record<string, unknown>): Resolve => (q) =>
    q.terminal === "maybeSingle" && q.table === table
      ? { data: row, error: null }
      : { data: null, error: null };

  it("contact: new tag emits contact.tag_added only with new ones, and the origin of the service", async () => {
    const cap = makeCap({ rpcResult: { data: { observado: true }, error: null } });
    await crmManageTags.handler(
      { target_kind: "contact", target_id: CONTACT, add: ["VCA", "antiga"], remove: undefined },
      makeCtx(rowLocal("contacts", { id: CONTACT, tags: ["antiga"] }), cap),
    );

    const [event, ...rest] = emitidos(cap);
    expect(rest).toEqual([]);
    expect(event).toMatchObject({
      p_event_type: "contact.tag_added",
      p_entity_kind: "contact",
      p_entity_id: CONTACT,
      p_organization_id: ORG,
      p_payload: {
        added_tags: ["vca"],
        tags: ["antiga", "vca"],
        service_origin: { kind: "command", observed: { observado: true } },
      },
    });
    expect(cap.rpc).toContainEqual({
      fn: "fn_service_observe_command",
      args: { p_org: ORG, p_contact: CONTACT },
    });
  });

  it("lead: new tag emits lead.tag_added with the origin of the card contact", async () => {
    const cap = makeCap({ rpcResult: { data: { observado: true }, error: null } });
    await crmManageTags.handler(
      { target_kind: "lead", target_id: CONV, add: ["vca"], remove: undefined },
      makeCtx(rowLocal("crm_leads", { id: CONV, tags: [], contact_id: CONTACT }), cap),
    );

    expect(emitidos(cap)).toEqual([
      expect.objectContaining({
        p_event_type: "lead.tag_added",
        p_entity_kind: "crm_lead",
        p_entity_id: CONV,
        p_payload: expect.objectContaining({ added_tags: ["vca"], tags: ["vca"] }),
      }),
    ]);
    expect(cap.rpc).toContainEqual({
      fn: "fn_service_observe_command",
      args: { p_org: ORG, p_contact: CONTACT },
    });
  });

  it("tag that the contact already had does not issue", async () => {
    const cap = makeCap();
    await crmManageTags.handler(
      { target_kind: "contact", target_id: CONTACT, add: ["vca"], remove: undefined },
      makeCtx(rowLocal("contacts", { id: CONTACT, tags: ["vca"] }), cap),
    );
    expect(emitidos(cap)).toEqual([]);
  });

  it("just remove it does not emit", async () => {
    const cap = makeCap();
    await crmManageTags.handler(
      { target_kind: "contact", target_id: CONTACT, add: undefined, remove: ["vca"] },
      makeCtx(rowLocal("contacts", { id: CONTACT, tags: ["vca"] }), cap),
    );
    expect(emitidos(cap)).toEqual([]);
  });

  it("conversation has no tag event: does not emit", async () => {
    const cap = makeCap();
    await crmManageTags.handler(
      { target_kind: "conversation", target_id: CONV, add: ["vca"], remove: undefined },
      makeCtx(rowLocal("conversations", { id: CONV, tags: [] }), cap),
    );
    expect(emitidos(cap)).toEqual([]);
  });

  it("failure to issue does not undo the recorded tag", async () => {
    const cap = makeCap({ rpcResult: { data: null, error: { message: "fora do ar" } } });
    const response = (await crmManageTags.handler(
      { target_kind: "contact", target_id: CONTACT, add: ["vca"], remove: undefined },
      makeCtx(rowLocal("contacts", { id: CONTACT, tags: [] }), cap),
    )) as { tags: string[] };
    expect(response.tags).toEqual(["vca"]);
    expect(cap.updates).toContainEqual({ table: "contacts", values: { tags: ["vca"] } });
  });
});

describe("crm_get_queue_status", () => {
  const now = new Date("2026-07-18T12:00:00.000Z");

  const resolve: Resolve = (q) => {
    if (q.table === "conversations" && q.select === "awaiting_since") {
      return {
        data: [
          { awaiting_since: new Date(now.getTime() - 10_000).toISOString() },
          { awaiting_since: new Date(now.getTime() - 20_000).toISOString() },
          { awaiting_since: new Date(now.getTime() - 30_000).toISOString() },
        ],
        error: null,
      };
    }
    if (q.table === "user_organizations") {
      return { data: [{ user_id: USER }, { user_id: USER_B }], error: null };
    }
    if (["channel_sessions", "channel_routing_policies", "channel_routing_responsibles"].includes(q.table)) {
      throw new Error("organization_summary must not resolve an individual channel policy");
    }
    if (q.table === "attendant_availability") {
      return {
        data: [
          { user_id: USER, capacity: 5, schedule: {} },
          { user_id: USER_B, capacity: 5, schedule: {} },
        ],
        error: null,
      };
    }
    return { data: [], error: null };
  };

  it("exact numbers: queue_size=3, avg_wait_seconds=20, online_eligible_count=2", async () => {
    const cap = makeCap();
    const response = await getQueueStatus(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      makeSupabase(resolve, cap) as any,
      ORG,
      now,
    );
    expect(response).toEqual({ queue_size: 3, avg_wait_seconds: 20, online_eligible_count: 2 });
  });

  it("Availability without active membership does not count as eligible", async () => {
    const only: Resolve = (q) => q.table === "user_organizations"
      ? { data: [{ user_id: USER }], error: null } : resolve(q);
    const response = await getQueueStatus(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      makeSupabase(only, makeCap()) as any, ORG, now,
    );
    expect(response).toEqual({ queue_size: 3, avg_wait_seconds: 20, online_eligible_count: 1 });
  });

  it("error reading membership is not published as zero eligible", async () => {
    const failed: Resolve = (q) => q.table === "user_organizations"
      ? { data: null, error: { message: "membership unavailable" } } : resolve(q);
    await expect(getQueueStatus(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      makeSupabase(failed, makeCap()) as any, ORG, now,
    )).rejects.toThrow("membership unavailable");
  });

  it("tool handler returns the documented shape", async () => {
    const cap = makeCap();
    const response = (await crmGetQueueStatus.handler({}, makeCtx(resolve, cap))) as Record<string, unknown>;
    expect(Object.keys(response).sort()).toEqual([
      "avg_wait_seconds",
      "online_eligible_count",
      "queue_size",
    ]);
  });
});
