import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => true }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const ORG_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const USER_A = "aaaaaaaa-3333-4000-8000-00000000000a";
const USER_B = "bbbbbbbb-3333-4000-8000-00000000000b";
const CONV_A = "aaaaaaaa-1111-4000-8000-00000000000a";
const CONTACT_A = "aaaaaaaa-5555-4000-8000-00000000000a";
const SILENCE_A = "2026-10-20T12:00:00.000Z";

type Row = Record<string, unknown>;

function findRow(rows: Row[], id: string): Row {
  const foundRow = rows.find((l) => l.id === id);
  if (!foundRow) throw new Error(`dublê sem a linha ${id}`);
  return foundRow;
}

interface State {
  tabelas: Record<string, Row[]>;
  /** Every RPC call, in order — this proves who attempted a write. */
  rpcs: Array<{ nome: string; params: Row }>;
  /** Assignments actually applied by the fake `fn_conversation_assign`. */
  escritasDeComando: Row[];
  erroNaLeituraDoDono?: boolean;
  aposLeituraDoDono?: () => void;
  antesDeAtribuir?: () => void;
  reciboVazio?: boolean;
}

function fakeClient(state: State) {
  function builder(tableName: string) {
    const filters: Array<(l: Row) => boolean> = [];
    let updatePatch: Row | null = null;
    let columns = "";
    let insertedRow: Row | null = null;
    const getRows = () => (state.tabelas[tableName] ??= []);
    const applyChanges = () => {
      const targets = getRows().filter((l) => filters.every((f) => f(l)));
      if (updatePatch) for (const l of targets) Object.assign(l, updatePatch);
      return targets.map((l) => ({ ...l }));
    };
    const q = {
      select: (fields: string) => { columns = fields; return q; },
      update: (v: Row) => {
        updatePatch = v;
        return q;
      },
      insert: (v: Row) => {
        insertedRow = v;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push((l) => l[c] === v);
        return q;
      },
      is: (c: string, v: unknown) => {
        filters.push((l) => (l[c] ?? null) === v);
        return q;
      },
      in: (c: string, vs: unknown[]) => {
        filters.push((l) => vs.includes(l[c]));
        return q;
      },
      order: () => q,
      limit: () => q,
      range: () => q,
      maybeSingle: async () => {
        if (insertedRow) {
          const row = { ...insertedRow };
          getRows().push(row);
          return { data: row, error: null };
        }
        // Responses are independent snapshots, as with PostgREST HTTP.
        const data = applyChanges()[0] ?? null;
        if (tableName === "conversations" && columns === "assigned_to_user_id") {
          if (state.erroNaLeituraDoDono) return { data: null, error: { message: "indisponível" } };
          state.aposLeituraDoDono?.();
        }
        return { data, error: null };
      },
      single: async () => {
        if (insertedRow) {
          const row = { ...insertedRow };
          getRows().push(row);
          return { data: row, error: null };
        }
        const target = applyChanges()[0];
        if (!target) throw new Error(`dublê: nenhuma linha em ${tableName}`);
        return { data: target, error: null };
      },
      then: (
        onSuccess: (v: unknown) => unknown,
        onError: (e: unknown) => unknown,
      ) => {
        if (insertedRow) {
          const row = { ...insertedRow };
          getRows().push(row);
          return Promise.resolve({ data: row, error: null }).then(onSuccess, onError);
        }
        return Promise.resolve({ data: applyChanges(), error: null }).then(onSuccess, onError);
      },
    };
    return q;
  }

  return {
    from: builder,
    rpc: async (name: string, params: Row) => {
      state.rpcs.push({ nome: name, params });
      if (name === "fn_conversation_assign") {
        // Database function contract: matches `id` AND `organization_id`; with no row,
        // returns an empty result without an error (migration 0667).
        const conversation = (state.tabelas.conversations ?? []).find(
          (c) => c.id === params.p_conversation_id && c.organization_id === params.p_organization_id,
        );
        state.antesDeAtribuir?.();
        if (!conversation || state.reciboVazio) return { data: [], error: null };
        // SETOF conversations: failing the comparison returns [], without an SQL error.
        if (params.p_enforce_expected && conversation.assigned_to_user_id !== params.p_expected_assignee) {
          return { data: [], error: null };
        }
        state.escritasDeComando.push({ ...params });
        conversation.assigned_to_user_id = (params.p_to_user_id as string | null) ?? null;
        conversation.assignee_kind = params.p_to_user_id ? "user" : null;
        return { data: [{ ...conversation }], error: null };
      }
      return { data: null, error: null };
    },
  };
}

/** Mutable session per test (hoisted: created before imports). */
const session = vi.hoisted(() => ({ orgId: "", role: "agent", userId: "" }));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: session.userId, idioma: "pt-BR" },
    org: { orgId: session.orgId, role: session.role },
  })),
}));

let state: State;

function seedState(options: { dono: string | null } = { dono: USER_A }) {
  state = {
    tabelas: {
      conversations: [
        {
          id: CONV_A,
          organization_id: ORG_A,
          contact_id: CONTACT_A,
          status: "open",
          // `assignee_kind='user'` requires an owner (CHECK 0032); without an owner,
          // the conversation is already assigned to the AI.
          assigned_to_user_id: options.dono,
          assignee_kind: options.dono ? "user" : "ai",
          bot_silenced_until: options.dono ? SILENCE_A : null,
          last_handoff_at: options.dono ? SILENCE_A : null,
        },
      ],
      contacts: [
        { id: CONTACT_A, organization_id: ORG_A, ai_opt_out: false, force_human: options.dono !== null },
      ],
    },
    rpcs: [],
    escritasDeComando: [],
  };
  vi.mocked(createClient).mockResolvedValue(fakeClient(state) as unknown as SupabaseClient);
}

function callAs(org: string, userId: string, role = "agent") {
  session.orgId = org;
  session.userId = userId;
  session.role = role;
  return POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONV_A}/reactivate-bot`, { method: "POST" }),
    { params: Promise.resolve({ id: CONV_A }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  session.orgId = "";
  session.userId = "";
  session.role = "agent";
  seedState();
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
});

describe("reactivate-bot — another tenant's conversation does not exist for me (#3436)", () => {
  it("tenant B agent on tenant A's conversation: 404 and NOTHING is written", async () => {
    const beforeSnapshot = { ...findRow(state.tabelas.conversations!, CONV_A) };

    const response = await callAs(ORG_B, USER_B);
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error.code).toBe("not_found");
    // The other tenant's row remains byte-for-byte unchanged.
    expect(findRow(state.tabelas.conversations!, CONV_A)).toEqual(beforeSnapshot);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      organization_id: ORG_A,
      assigned_to_user_id: USER_A,
      assignee_kind: "user",
      bot_silenced_until: SILENCE_A,
    });
    // Neither the assignment RPC nor the handback signal was called.
    expect(state.rpcs).toHaveLength(0);
    expect(state.escritasDeComando).toHaveLength(0);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("tenant B agent on tenant A's UNOWNED conversation: still 404 (the owner check is not what blocks it)", async () => {
    seedState({ dono: null });

    const res = await callAs(ORG_B, USER_B);

    expect(res.status).toBe(404);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      organization_id: ORG_A,
      assigned_to_user_id: null,
      assignee_kind: "ai",
    });
    expect(state.rpcs).toHaveLength(0);
  });

  it("CONTROL: tenant A agent really hands back their own conversation (200)", async () => {
    seedState({ dono: null });

    const res = await callAs(ORG_A, USER_A);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.reactivated).toBe(true);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      organization_id: ORG_A,
      assignee_kind: "ai",
      status: "ai_handling",
      bot_silenced_until: null,
    });
    // The contact's hard lock was cleared (the defect fixed by `retomada.ts`).
    expect((state.tabelas.contacts ?? []).find((c) => c.id === CONTACT_A)?.force_human).toBe(false);
    expect(state.rpcs.map((r) => r.nome)).toContain("emit_event");
    const event = state.rpcs.find((r) => r.nome === "emit_event");
    expect(event?.params.p_payload).toMatchObject({ conversation_id: CONV_A, organization_id: ORG_A });
  });

  it("CONTROL: tenant A agent also cannot hand back a COLLEAGUE's conversation in the same organization", async () => {
    // This depends on the route rule, not the organization filter: it proves
    // both invariants work together.
    seedState({ dono: USER_A });

    const res = await callAs(ORG_A, "aaaaaaaa-9999-4000-8000-00000000000a");

    expect(res.status).toBe(403);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      assigned_to_user_id: USER_A,
      assignee_kind: "user",
    });
    expect(state.escritasDeComando).toHaveLength(0);
  });
});


describe("reactivate-bot — read failure and concurrency", () => {
  function expectRefusalWithoutResume() {
    expect(findRow(state.tabelas.contacts!, CONTACT_A).force_human).toBe(true);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      assignee_kind: "user", bot_silenced_until: SILENCE_A, last_handoff_at: SILENCE_A,
    });
    expect(state.escritasDeComando).toEqual([]);
    expect(state.rpcs.map((r) => r.nome)).not.toContain("emit_event");
    expect(state.rpcs.map((r) => r.nome)).not.toContain("fn_passagem_devolvida");
    expect(audit).not.toHaveBeenCalled();
  }

  it("rejects an owner lookup error without treating the conversation as unowned", async () => {
    state.erroNaLeituraDoDono = true;
    const res = await callAs(ORG_A, USER_A);
    expect(res.status).toBe(500);
    expectRefusalWithoutResume();
    expect(state.rpcs).toEqual([]);
  });

  it("a colleague takes over between the route lookup and reread: reject without handing back", async () => {
    state.aposLeituraDoDono = () => {
      findRow(state.tabelas.conversations!, CONV_A).assigned_to_user_id = USER_B;
    };
    const res = await callAs(ORG_A, USER_A);
    expect(res.status).toBe(409);
    expect(findRow(state.tabelas.conversations!, CONV_A).assigned_to_user_id).toBe(USER_B);
    expectRefusalWithoutResume();
    expect(state.rpcs).toEqual([]);
  });

  it("a colleague takes over after the reread: CAS does not take it from them or emit a resume signal", async () => {
    state.antesDeAtribuir = () => {
      findRow(state.tabelas.conversations!, CONV_A).assigned_to_user_id = USER_B;
    };
    const res = await callAs(ORG_A, USER_A);
    expect(res.status).toBe(409);
    expect(findRow(state.tabelas.conversations!, CONV_A).assigned_to_user_id).toBe(USER_B);
    expectRefusalWithoutResume();
  });

  it("another release leaves the conversation unowned: an empty CAS result does not authorize resuming on its own", async () => {
    state.antesDeAtribuir = () => {
      Object.assign(findRow(state.tabelas.conversations!, CONV_A), {
        assigned_to_user_id: null, assignee_kind: null,
      });
    };
    const res = await callAs(ORG_A, USER_A);
    expect(res.status).toBe(409);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      assigned_to_user_id: null, assignee_kind: null, bot_silenced_until: SILENCE_A,
    });
    expect(findRow(state.tabelas.contacts!, CONTACT_A).force_human).toBe(true);
    expect(state.escritasDeComando).toEqual([]);
    expect(state.rpcs.map((r) => r.nome)).toEqual(["fn_conversation_assign"]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("an RPC without an error but without a returned row does not authorize success effects", async () => {
    state.reciboVazio = true;
    const res = await callAs(ORG_A, USER_A);
    expect(res.status).toBe(409);
    expectRefusalWithoutResume();
  });

  it("control: ownership remains unchanged and the full handback completes", async () => {
    const res = await callAs(ORG_A, USER_A);
    expect(res.status).toBe(200);
    expect(findRow(state.tabelas.conversations!, CONV_A)).toMatchObject({
      assigned_to_user_id: null, bot_silenced_until: null, assignee_kind: "ai",
    });
    expect(state.rpcs.map((r) => r.nome)).toContain("emit_event");
  });
});
