// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: null as unknown as SupabaseClient,
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.db }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.db }));
vi.mock("@/lib/leads/entrada-automatica-no-funil", () => ({
  openDealForNewConversation: async () => ({ criado: false, motivo: "nao_configurado" }),
}));

import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";

import { createContactHandler } from "./_handler";

const ORG = "c0d00000-0000-4000-8000-000000000001";
const OTHER_ORG = "c0d00000-0000-4000-8000-000000000002";
const AGENT = "c0d00000-1111-4000-8000-000000000001";
const COLLEAGUE = "c0d00000-1111-4000-8000-000000000002";
const MANAGER = "c0d00000-1111-4000-8000-000000000003";
const CONTACT = "c0d00000-3333-4000-8000-000000000001";
const CONVERSATION = "c0d00000-4444-4000-8000-000000000001";
const SESSION = "c0d00000-2222-4000-8000-000000000001";

type Rpc = { nome: string; args: Record<string, unknown> };

type Scenario = {
  /** `organizations.settings.visibility_mode` for the organization in context. */
  modo?: string | null;
  /** The contact INSERT fails with this error (existing contact, etc.). */
  erroDoInsert?: { code: string; message: string; details?: string; constraint?: string };
  /** The claim RPC returns zero rows when the conversation already has an owner. */
  conversaJaTinhaDono?: boolean;
  /** The claim RPC fails (network, permission). */
  erroDoClaim?: { message: string };
};

function fakeDatabase(scenario: Scenario = {}) {
  const rpcs: Rpc[] = [];
  const reads: Array<{ tabela: string; filtros: Array<[string, unknown]> }> = [];

  const SAVED_CONTACT = {
    id: CONTACT,
    organization_id: ORG,
    name: "Cliente Novo",
    display_name: null,
    is_group: false,
    is_personal: false,
    phone_number: "5532999990000",
    email: null,
    cpf_hash: null,
    created_at: "2026-11-05T00:00:00Z",
    updated_at: "2026-11-05T00:00:00Z",
  };

  const result = (
    table: string,
    filters: Array<[string, unknown]>,
    op: string,
    resultShape: "single" | "lista",
  ) => {
    if (table === "channel_sessions") {
      return {
        data: [
          {
            id: SESSION,
            organization_id: ORG,
            provider: "whatsapp",
            status: "WORKING",
            archived_at: null,
            created_at: "2026-01-01T00:00:00Z",
            metadata: {},
          },
        ],
        error: null,
      };
    }
    if (table === "organizations") {
      return { data: { settings: { visibility_mode: scenario.modo ?? "own" } }, error: null };
    }
    if (table === "contacts") {
      // Only the INSERT fails. The second lookup by phone turns the
      // 23505 into a 409 `contact_exists`.
      if (op === "insert" && scenario.erroDoInsert) return { data: null, error: scenario.erroDoInsert };
      return { data: resultShape === "lista" ? [SAVED_CONTACT] : SAVED_CONTACT, error: null };
    }
    return { data: [], error: null };
  };

  const queryChain = (table: string, filters: Array<[string, unknown]>) => {
    let op = "select";
    const link = {
      select: () => link,
      insert: () => {
        op = "insert";
        return link;
      },
      update: () => link,
      upsert: () => link,
      delete: () => link,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return link;
      },
      in: (c: string, v: unknown) => {
        filters.push([c, v]);
        return link;
      },
      is: (c: string, v: unknown) => {
        filters.push([c, v]);
        return link;
      },
      or: () => link,
      not: () => link,
      order: () => link,
      limit: () => link,
      single: () => Promise.resolve(result(table, filters, op, "single")),
      maybeSingle: () => Promise.resolve(result(table, filters, op, "single")),
      then: (ok: (r: unknown) => unknown) =>
        Promise.resolve(result(table, filters, op, "lista")).then(ok),
    };
    return link;
  };

  const db = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = [];
      reads.push({ tabela: table, filtros: filters });
      return queryChain(table, filters);
    },
    rpc: async (rpcName: string, args: Record<string, unknown> = {}) => {
      rpcs.push({ nome: rpcName, args });
      if (rpcName === "fn_service_begin") {
        return {
          data: {
            organization_id: ORG,
            contact_id: CONTACT,
            conversation_id: CONVERSATION,
            service_revision: 1,
            demanda_id: null,
            demanda_revision: null,
            status: "open",
            demanda_fechada_em: null,
          },
          error: null,
        };
      }
      if (rpcName === "fn_conversation_assign") {
        if (scenario.erroDoClaim) return { data: null, error: scenario.erroDoClaim };
        if (scenario.conversaJaTinhaDono) return { data: [], error: null };
        return {
          data: [
            {
              id: CONVERSATION,
              organization_id: ORG,
              contact_id: CONTACT,
              assigned_to_user_id: args.p_to_user_id,
              status: "claimed",
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;

  return { db, rpcs, leituras: reads };
}

function context(actor: Actor, organizationId = ORG): HandlerCtx {
  return { organization_id: organizationId, actor, requestId: "req-3479" } as HandlerCtx;
}

const input = {
  name: "Cliente Novo",
  phone_number: "32999990000",
  source: "manual",
} as Parameters<typeof createContactHandler>[2];

const agent: Actor = { type: "user", id: AGENT, role: "agent" };
const manager: Actor = { type: "user", id: MANAGER, role: "manager" };

function findDatabaseClaim(rpcs: Rpc[]): Rpc | undefined {
  return rpcs.find((r) => r.nome === "fn_conversation_assign");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("contact creation in 'Only yours' mode — the human agent gets the new conversation", () => {
  it("⭐ assigns the conversation to the agent who creates a contact with a phone, using CAS to claim only if unassigned", async () => {
    const database = fakeDatabase({ modo: "own" });
    mocks.db = database.db;

    const output = await createContactHandler(database.db, context(agent), input);

    expect(output.action).toBe("created");
    const claim = findDatabaseClaim(database.rpcs);
    expect(claim).toBeDefined();
    expect(claim!.args).toMatchObject({
      p_organization_id: ORG,
      p_conversation_id: CONVERSATION,
      p_to_user_id: AGENT,
      p_reason: "claim",
      p_enforce_expected: true,
    });
    // An ABSENT owner means "claim if unassigned": an existing owner makes CAS
    // return zero rows, so nobody loses the conversation they are handling.
    expect(claim!.args.p_expected_assignee).toBeUndefined();
  });

  it("assigns the creator, never a colleague, even when another ID appears in the scenario", async () => {
    const database = fakeDatabase({ modo: "own" });
    mocks.db = database.db;

    await createContactHandler(database.db, context(agent), input);

    const ids = database.rpcs
      .filter((r) => r.nome === "fn_conversation_assign")
      .map((r) => r.args.p_to_user_id);
    expect(ids).toEqual([AGENT]);
    expect(ids).not.toContain(COLLEAGUE);
  });

  it("control (b): managers and admins create as before, without claiming or reading visibility mode", async () => {
    const database = fakeDatabase({ modo: "own" });
    mocks.db = database.db;

    await createContactHandler(database.db, context(manager), input);

    expect(findDatabaseClaim(database.rpcs)).toBeUndefined();
    expect(database.leituras.some((l) => l.tabela === "organizations")).toBe(false);
  });

  it("control (e): does not change behavior when the mode is off (everyone can see everything)", async () => {
    for (const mode of ["all", "own_and_unassigned", "own_and_sector"]) {
      const database = fakeDatabase({ modo: mode });
      mocks.db = database.db;

      await createContactHandler(database.db, context(agent), input);

      expect(findDatabaseClaim(database.rpcs), `modo ${mode}`).toBeUndefined();
    }
  });

  it("control (c): does not reassign an owned conversation; zero rows means no action", async () => {
    const database = fakeDatabase({ modo: "own", conversaJaTinhaDono: true });
    mocks.db = database.db;

    const output = await createContactHandler(database.db, context(agent), input);

    expect(output.action).toBe("created");
    // The normal claim was attempted, but without ownership side effects:
    // no "claimed" event and no timeline activity.
    expect(
      database.rpcs.filter(
        (r) => r.nome === "emit_event" && r.args.p_event_type === "conversation.claimed",
      ),
    ).toEqual([]);
  });

  it("control (d): returns 409 for an existing contact before creating a conversation or assigning an owner", async () => {
    const database = fakeDatabase({
      modo: "own",
      erroDoInsert: { code: "23505", message: "duplicate key value violates unique constraint" },
    });
    mocks.db = database.db;

    await expect(createContactHandler(database.db, context(agent), input)).rejects.toMatchObject({
      status: 409,
    });

    expect(database.rpcs.some((r) => r.nome === "fn_service_begin")).toBe(false);
    expect(findDatabaseClaim(database.rpcs)).toBeUndefined();
  });

  it("does not fail contact creation when the claim fails, because the contact is already saved", async () => {
    const database = fakeDatabase({
      modo: "own",
      erroDoClaim: { message: "could not serialize access" },
    });
    mocks.db = database.db;

    const output = await createContactHandler(database.db, context(agent), input);

    expect(output.action).toBe("created");
  });

  it("does not treat a server or AI agent token as the human agent: no lookup or claim", async () => {
    for (const actor of [
      { type: "api_token", id: "tok-1" } as Actor,
      { type: "ai_agent", id: "run-1", role: "agent" } as Actor,
    ]) {
      const database = fakeDatabase({ modo: "own" });
      mocks.db = database.db;

      await createContactHandler(database.db, context(actor), input);

      expect(findDatabaseClaim(database.rpcs)).toBeUndefined();
      expect(database.leituras.some((l) => l.tabela === "organizations")).toBe(false);
    }
  });

  it("control (f): reads visibility mode from the organization in CONTEXT, never another organization", async () => {
    const database = fakeDatabase({ modo: "own" });
    mocks.db = database.db;

    await createContactHandler(database.db, context(agent, OTHER_ORG), input);

    const read = database.leituras.find((l) => l.tabela === "organizations");
    expect(read?.filtros).toContainEqual(["id", OTHER_ORG]);
    expect(database.rpcs.find((r) => r.nome === "fn_conversation_assign")?.args).toMatchObject({
      p_organization_id: OTHER_ORG,
    });
  });
});
