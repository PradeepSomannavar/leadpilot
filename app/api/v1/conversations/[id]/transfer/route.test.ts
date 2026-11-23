import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { GET, POST } from "./route";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";
const DESTINATION = "aaaaaaaa-4444-4000-8000-000000000004";
const CONV_A = "aaaaaaaa-1111-4000-8000-000000000001";
const CONTACT_A = "aaaaaaaa-5555-4000-8000-000000000009";
const OLD_NUMBER = "aaaaaaaa-8888-4000-8000-000000000001";
const NEW_NUMBER = "aaaaaaaa-8888-4000-8000-000000000002";

type Row = Record<string, unknown>;

interface State {
  conversations: Row[];
  members: Row[];
  /** Every RPC called by the route, in order — and by which client (session or admin). */
  rpcs: Array<{ nome: string; params: Row; cliente: "sessao" | "admin" }>;
  /** Tables touched by each client — this is how we prove who wrote. */
  tables: { sessao: string[]; admin: string[] };
  newNumber: string | null;
  dealPreview: { tem_negocio: boolean; leva: boolean; dono_user_id: string | null } | null;
  sessions: Row[];
}

function conversation(extra: Row = {}): Row {
  return {
    id: CONV_A,
    organization_id: ORG_A,
    contact_id: CONTACT_A,
    status: "open",
    assigned_to_user_id: USER,
    assignee_kind: "user",
    channel_session_id: OLD_NUMBER,
    ...extra,
  };
}

/** Fake with a PREDICATE (same as the sibling routes): the row only appears when EVERY filter matches. */
function fakeClient(state: State, label: "sessao" | "admin") {
  function builder(table: string) {
    state.tables[label].push(table);
    const filters: Array<[string, unknown]> = [];
    const rows = () =>
      table === "conversations"
        ? state.conversations
        : table === "user_organizations"
          ? state.members
          : table === "channel_sessions"
            ? state.sessions
            : [];
    const matches = (l: Row) => filters.every(([c, v]) => l[c] === v);
    const q = {
      select: () => q,
      update: () => q,
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      is: () => q,
      in: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: rows().find(matches) ?? null, error: null }),
      then: (onSuccess: (v: unknown) => unknown, onError: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows().filter(matches), error: null }).then(onSuccess, onError),
    };
    return q;
  }
  return {
    from: builder,
    rpc: async (name: string, params: Row) => {
      state.rpcs.push({ nome: name, params, cliente: label });
      if (name === "fn_previa_do_negocio_na_transferencia") {
        return { data: state.dealPreview ? [state.dealPreview] : [], error: null };
      }
      if (name === "fn_conversation_assign") {
        const conv = state.conversations.find((c) => c.id === params.p_conversation_id);
        if (!conv) return { data: [], error: null };
        conv.assigned_to_user_id = params.p_to_user_id as string;
        if (state.newNumber) conv.channel_session_id = state.newNumber;
        return { data: [conv], error: null };
      }
      if (name === "fn_numero_da_transferencia") {
        return { data: state.newNumber, error: null };
      }
      return { data: null, error: null };
    },
  };
}

/** Mutable per test, read from inside the mock (hoisted: created before the imports). */
const auth = vi.hoisted(() => ({ negar: false }));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(() =>
    auth.negar
      ? {
          ok: false,
          response: NextResponse.json(
            { error: { code: "forbidden_role", message: "Sem permissão." } },
            { status: 403 },
          ),
        }
      : {
          ok: true,
          user: { id: "aaaaaaaa-3333-4000-8000-000000000003", idioma: "pt-BR" },
          org: { orgId: "aaaaaaaa-0000-4000-8000-000000000001", role: "agent" },
        },
  ),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => {}),
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: vi.fn(async () => {}),
}));

let state: State;

beforeEach(() => {
  vi.clearAllMocks();
  auth.negar = false;
  state = {
    conversations: [conversation()],
    members: [
      { organization_id: ORG_A, user_id: DESTINATION, role: "agent", revoked_at: null },
    ],
    rpcs: [],
    tables: { sessao: [], admin: [] },
    newNumber: null,
    dealPreview: null,
    sessions: [],
  };
  vi.mocked(createClient).mockResolvedValue(fakeClient(state, "sessao") as unknown as SupabaseClient);
  vi.mocked(createAdminClient).mockReturnValue(
    fakeClient(state, "admin") as unknown as SupabaseClient,
  );
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
});

function req(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONV_A}/transfer`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const params = { params: Promise.resolve({ id: CONV_A }) };

function transfer() {
  return POST(req({ to_user_id: DESTINATION, reason: "cliente pediu o financeiro" }), params);
}

/** The audit metadata of the transfer. */
function transferMetadata(): Record<string, unknown> {
  const entrada = vi
    .mocked(audit)
    .mock.calls.map(([e]) => e)
    .find((e) => e.action === "conversation.transferred");
  return (entrada?.metadata ?? {}) as Record<string, unknown>;
}

describe("POST /api/v1/conversations/[id]/transfer — the deal rule belongs to the database (#4019)", () => {
  it("the route does not write to the pipeline: the assignment request carries the card", async () => {
    const res = await transfer();

    expect(res.status).toBe(200);
    // The conversation changed owner, as always.
    expect(state.conversations[0]?.assigned_to_user_id).toBe(DESTINATION);
    // The request is the USUAL one — no 8th argument. The `false` default is the
    // #4019 rule: transferring carries the card, even from another owner.
    expect(state.rpcs.find((r) => r.nome === "fn_conversation_assign")?.params).toEqual({
      p_organization_id: ORG_A,
      p_conversation_id: CONV_A,
      p_to_user_id: DESTINATION,
      p_reason: "transfer",
      p_enforce_expected: false,
    });
    // No pipeline table goes through the route: the RPC carries the card, in the
    // same transaction.
    expect(state.tables.sessao).not.toContain("crm_leads");
    expect(state.tables.admin).toEqual(["user_organizations"]);
    expect(transferMetadata()).not.toHaveProperty("negocio_aberto");
  });

  it("the route does not depend on the pipeline: an orphan conversation and a read failure change nothing", async () => {
    state.conversations = [conversation({ contact_id: null })];

    const res = await transfer();

    expect(res.status).toBe(200);
    expect(state.rpcs.filter((r) => r.nome === "fn_conversation_assign")).toHaveLength(1);
    expect(state.tables.sessao.filter((t) => t === "crm_leads")).toHaveLength(0);
  });

  it("no new automation trigger: the route emits only the events it already emitted", async () => {
    const res = await transfer();

    expect(res.status).toBe(200);
    const events = state.rpcs
      .filter((r) => r.nome === "emit_event")
      .map((r) => r.params.p_event_type);
    expect(events).toEqual(["conversation.transferred"]);
    expect(events).not.toContain("conversation.assigned");
    expect(registrarTrocaDeComando).toHaveBeenCalledTimes(1);
  });

  it("the audit entry stays the same", async () => {
    await transfer();

    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.transferred",
        actorUserId: USER,
        organizationId: ORG_A,
        resourceId: CONV_A,
        metadata: expect.objectContaining({
          to_user_id: DESTINATION,
          note: "cliente pediu o financeiro",
        }),
      }),
    );
  });
});

describe("#3642 (doc 237, 2-A) — the number in the transfer", () => {
  it("the audit records the old and new numbers when the conversation changes number", async () => {
    state.newNumber = NEW_NUMBER;

    const res = await transfer();

    expect(res.status).toBe(200);
    expect(transferMetadata()).toMatchObject({
      numero_anterior: OLD_NUMBER,
      numero_novo: NEW_NUMBER,
    });
  });

  it("CONTROL: a conversation that stays on the same number records the same number on both sides", async () => {
    await transfer();

    expect(transferMetadata()).toMatchObject({
      numero_anterior: OLD_NUMBER,
      numero_novo: OLD_NUMBER,
    });
  });

  function preview(toUserId: string) {
    return GET(
      new NextRequest(
        `http://localhost/api/v1/conversations/${CONV_A}/transfer?to_user_id=${toUserId}`,
      ),
      params,
    );
  }

  it("the dialog preview returns the number the conversation moves to", async () => {
    state.newNumber = NEW_NUMBER;
    state.sessions = [
      { id: NEW_NUMBER, organization_id: ORG_A, display_name: "Vendas B", phone_number: "+5511988887777" },
    ];

    const res = await preview(DESTINATION);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { numero: Record<string, unknown> | null } };
    expect(body.data.numero).toEqual({
      channel_session_id: NEW_NUMBER,
      display_name: "Vendas B",
      phone_number: "+5511988887777",
    });
    expect(state.rpcs.find((r) => r.nome === "fn_numero_da_transferencia")?.params).toEqual({
      p_organization_id: ORG_A,
      p_conversation_id: CONV_A,
      p_to_user_id: DESTINATION,
    });
    // Read only: nobody changed owner.
    expect(state.rpcs.some((r) => r.nome === "fn_conversation_assign")).toBe(false);
  });

  it("CONTROL: when the conversation stays where it is, the preview says `null`", async () => {
    const res = await preview(DESTINATION);
    const body = (await res.json()) as { data: { numero: unknown } };
    expect(body.data.numero).toBeNull();
  });

  it("#4312 — the dialog preview says WHO keeps the open deal", async () => {
    state.dealPreview = { tem_negocio: true, leva: false, dono_user_id: DESTINATION };
    state.newNumber = null;

    const res = await preview(DESTINATION);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { negocio: { leva: boolean; dono_user_id: string | null } | null };
    };
    expect(body.data.negocio).toEqual({ leva: false, dono_user_id: DESTINATION });
    // Whoever asks decides the response with their permission (the card's owner
    // hands over what is theirs; a non-owner sees the notice): the query is from the SESSION, not admin.
    const query = state.rpcs.find((r) => r.nome === "fn_previa_do_negocio_na_transferencia");
    expect(query?.cliente).toBe("sessao");
    expect(query?.params).toEqual({
      p_organization_id: ORG_A,
      p_conversation_id: CONV_A,
      p_to_user_id: DESTINATION,
    });
    // Read only: nobody changed owner.
    expect(state.rpcs.some((r) => r.nome === "fn_conversation_assign")).toBe(false);
  });

  it("#4312 — when the deal GOES ALONG, the preview says `leva: true`", async () => {
    state.dealPreview = { tem_negocio: true, leva: true, dono_user_id: USER };

    const res = await preview(DESTINATION);
    const body = (await res.json()) as {
      data: { negocio: { leva: boolean; dono_user_id: string | null } | null };
    };
    expect(body.data.negocio).toEqual({ leva: true, dono_user_id: USER });
  });

  it("#4312 CONTROL: without exactly one open deal, the deal preview is `null`", async () => {
    state.dealPreview = { tem_negocio: false, leva: false, dono_user_id: null };

    const res = await preview(DESTINATION);
    const body = (await res.json()) as { data: { negocio: unknown } };
    // Nothing to warn about: neither "goes along" nor "stays with someone else".
    expect(body.data.negocio).toBeNull();
  });

  it("a conversation the caller cannot see: 404, and the rule is not consulted", async () => {
    state.conversations = [];

    const res = await preview(DESTINATION);

    expect(res.status).toBe(404);
    expect(state.rpcs).toHaveLength(0);
  });

  it("a destination that is not an id: 400", async () => {
    const res = await preview("nao-e-uuid");
    expect(res.status).toBe(400);
  });
});

describe("#3732 — the number that changed enters the timeline", () => {
  /** The command change activity, as the route wrote it. */
  function commandChangeActivity(): { motivo?: string; payload?: Record<string, unknown> } {
    const call = vi.mocked(registrarTrocaDeComando).mock.calls.at(-1);
    return (call?.[0] ?? {}) as { motivo?: string; payload?: Record<string, unknown> };
  }

  it("when the conversation changes number, the line says which number it continues on", async () => {
    state.conversations = [conversation({ assigned_to_user_name: "Bruno Vendedor" })];
    state.newNumber = NEW_NUMBER;

    const res = await transfer();

    expect(res.status).toBe(200);
    expect(commandChangeActivity().motivo).toContain("Continues through Bruno Vendedor's number");
    expect(commandChangeActivity().payload).toMatchObject({
      to_user_id: DESTINATION,
      numero_anterior: OLD_NUMBER,
      numero_novo: NEW_NUMBER,
    });
  });

  it("CONTROL: on the same number, the line promises no change", async () => {
    await transfer();

    expect(commandChangeActivity().motivo).not.toContain("Continues through");
    expect(commandChangeActivity().payload).not.toHaveProperty("numero_novo");
  });
});
