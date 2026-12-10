import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { listConversationsQuerySchema } from "@/lib/schemas";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "55555555-5555-4555-8555-555555555555";

interface Row extends Record<string, unknown> {
  id: string;
}


function databaseOfList(rows: Row[]) {
  const applied: Record<string, unknown[]> = {};
  function chainTo(dataInitials: Row[]) {
    let data = dataInitials;
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    eq: (col: string, val: unknown) => {
      (applied[`eq:${col}`] ??= []).push(val);
      data = data.filter((r) => r[col] === val);
      return chain;
    },
    in: (col: string, vals: unknown[]) => {
      (applied[`in:${col}`] ??= []).push(vals);
      data = data.filter((r) => vals.includes(r[col]));
      return chain;
    },
    is: (col: string, val: unknown) => {
      (applied[`is:${col}`] ??= []).push(val);
      data = data.filter((r) => (val === null ? r[col] === null : r[col] === val));
      return chain;
    },
    gt: (col: string, val: unknown) => {
      (applied[`gt:${col}`] ??= []).push(val);
      data = data.filter((r) => (r[col] as number) > (val as number));
      return chain;
    },
    lt: (col: string, val: unknown) => {
      (applied[`lt:${col}`] ??= []).push(val);
      data = data.filter((r) => (r[col] as number) < (val as number));
      return chain;
    },
    not: () => chain,
    or: (expr: string) => {
      (applied["or"] ??= []).push(expr);
      return chain;
    },
    ilike: () => chain,
    then: (
      resolve: (v: { data: unknown; error: null }) => unknown,
      reject?: (e: unknown) => unknown,
    ) => Promise.resolve({ data: data, error: null }).then(resolve, reject),
    };
    return { cadeia: chain, linhas: () => data };
  }
  const main = chainTo(rows);
  const supabase = {
    from: (table: string) => (table === "conversations" ? main.cadeia : chainTo([]).cadeia),
  } as never;
  return { supabase, aplicados: applied, resultado: () => main.linhas() };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
};


function buildQ(params: Record<string, string>) {
  const url = new URL("http://x/api/v1/conversations");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return listConversationsQuerySchema.safeParse({
    status: url.searchParams.get("status") ?? undefined,
    exclude_finished: url.searchParams.get("exclude_finished") === "true" ? true : undefined,
    assigned_to: url.searchParams.get("assigned_to") ?? undefined,
    comando: url.searchParams.get("comando") ?? undefined,
    tag: url.searchParams.getAll("tag"),
    modo: url.searchParams.get("modo") ?? undefined,
    unread: url.searchParams.get("unread") ?? undefined,
    channel_session_id: url.searchParams.get("channel_session_id") ?? undefined,
    is_group: url.searchParams.get("is_group") ?? undefined,
    search: url.searchParams.get("search") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
  });
}

const FIXTURE: Row[] = [
  { id: "grupo-1", organization_id: ORG, is_group: true, group_chat_id: "1@g.us", contact_id: "ct-g", status: "open", assigned_to_user_id: null, comando_da_conversa: "aguardando", last_message_at: "2026-10-01T00:00:00Z", awaiting_since: "2026-10-01T00:00:00Z" },
  { id: "pessoa-1", organization_id: ORG, is_group: false, group_chat_id: null, contact_id: "ct-p", status: "open", assigned_to_user_id: null, comando_da_conversa: "aguardando", last_message_at: "2026-10-02T00:00:00Z", awaiting_since: "2026-10-02T00:00:00Z" },
];

describe("the is_group filter string (#2103)", () => {
  it('the schema delivers `is_group` as STRING "true" (the handler compares with string)', () => {
    const parsed = buildQ({ is_group: "true", limit: "50" });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.is_group).toBe("true");
  });

  it("Groups tab in FILA: returns only group conversations", async () => {
    const parsed = buildQ({ is_group: "true", comando: "aguardando", limit: "50" });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const { supabase } = databaseOfList(FIXTURE.map((r) => ({ ...r })));
    const r = await listConversationsHandler(supabase, ctx, parsed.data);
    expect(r.conversations.map((c) => c.id)).toEqual(["grupo-1"]);
  });

  it("Groups tab in ALL: returns only group conversations", async () => {
    const parsed = buildQ({ is_group: "true", limit: "50" });
    if (!parsed.success) throw new Error("parse falhou");
    const { supabase } = databaseOfList(FIXTURE.map((r) => ({ ...r })));
    const r = await listConversationsHandler(supabase, ctx, parsed.data);
    expect(r.conversations.map((c) => c.id)).toEqual(["grupo-1"]);
  });

  it("no group in base: empty list, no error", async () => {
    const parsed = buildQ({ is_group: "true", limit: "50" });
    if (!parsed.success) throw new Error("parse falhou");
    const { supabase } = databaseOfList(FIXTURE.filter((r) => r.is_group === false).map((r) => ({ ...r })));
    const r = await listConversationsHandler(supabase, ctx, parsed.data);
    expect(r.conversations).toEqual([]);
  });

  it("without is_group filter: continues to show everyone", async () => {
    const parsed = buildQ({ limit: "50" });
    if (!parsed.success) throw new Error("parse falhou");
    const { supabase } = databaseOfList(FIXTURE.map((r) => ({ ...r })));
    const r = await listConversationsHandler(supabase, ctx, parsed.data);
    expect(r.conversations.map((c) => c.id).sort()).toEqual(["grupo-1", "pessoa-1"]);
  });
});
