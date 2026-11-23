import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CURRENT_USER = "22222222-2222-4222-8222-222222222222";
const OTHER_USER = "33333333-3333-4333-8333-333333333333";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";

interface Row {
  id?: string;
  contact_id?: string | null;
  status?: string;
  assigned_to_user_id?: string | null;
  assignee_kind?: string | null;
  bot_silenced_until?: string | null;
  metadata?: unknown;
  contacts?: { force_human: boolean | null; ai_opt_out: boolean | null; is_blocked: boolean | null } | null;
}

function mockClient(row: Row | null) {
  const state = { payload: null as Record<string, unknown> | null, rpc: [] as string[] };
  const base: Record<string, unknown> = {};
  base.select = () => base;
  base.eq = () => base;
  base.maybeSingle = async () => ({ data: row, error: null });
  base.update = (payload: Record<string, unknown>) => {
    state.payload = payload;
    const updated: Record<string, unknown> = {};
    updated.eq = () => updated;
    updated.select = () => updated;
    updated.maybeSingle = async () => ({ data: { id: CONVERSATION, ...row, ...payload }, error: null });
    return updated;
  };
  const client = {
    from: () => base,
    rpc: async (name: string) => {
      state.rpc.push(name);
      return { data: null, error: null };
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return state;
}

const callRoute = (body: unknown = { ligado: true }) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/ia-com-dono`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSATION }) },
  );

function setSession(role = "agent") {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: CURRENT_USER, idioma: "en" },
    org: { orgId: ORG, role },
  } as Awaited<ReturnType<typeof requireRole>>);
}

const withOwner = (extra: Row = {}): Row => ({
  id: CONVERSATION,
  contact_id: "55555555-5555-4555-8555-555555555555",
  status: "claimed",
  assigned_to_user_id: CURRENT_USER,
  assignee_kind: "user",
  bot_silenced_until: "infinity",
  metadata: { handoff_tecnico: { chamado: "T-1" } },
  contacts: { force_human: false, ai_opt_out: false, is_blocked: false },
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  setSession();
});

describe("AI with owner: enable", () => {
  it("writes metadata.ai_com_dono and clears silence — and NOTHING ELSE (owner stays assigned)", async () => {
    const state = mockClient(withOwner());
    const res = await callRoute({ ligado: true });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.ai_com_dono).toBe(true);
    // The owner is unchanged: the response returns the owner by name.
    expect(body.data.dono_preservado).toBe(CURRENT_USER);

    const payload = state.payload!;
    expect(Object.keys(payload).sort()).toEqual(["bot_silenced_until", "metadata"]);
    expect(payload.bot_silenced_until).toBeNull();
    expect(payload.metadata).toEqual({ handoff_tecnico: { chamado: "T-1" }, ai_com_dono: true });
  });

  it("does NOT call fn_conversation_assign: no release and no claim", async () => {
    const state = mockClient(withOwner());
    await callRoute({ ligado: true });
    expect(state.rpc).toEqual([]);
  });

  it("preserves other jsonb markers (handoff_tecnico, devolucao_ao_rodizio)", async () => {
    const state = mockClient(
      withOwner({
        metadata: {
          handoff_tecnico: { chamado: "T-9" },
          devolucao_ao_rodizio: { devolucoes: 2 },
          ai_com_dono: false,
        },
      }),
    );
    await callRoute({ ligado: true });

    expect(state.payload!.metadata).toEqual({
      handoff_tecnico: { chamado: "T-9" },
      devolucao_ao_rodizio: { devolucoes: 2 },
      ai_com_dono: true,
    });
  });

  it("rejects a conversation with NO owner (nothing to preserve) without writing", async () => {
    const state = mockClient(withOwner({ assigned_to_user_id: null, assignee_kind: null }));
    const res = await callRoute({ ligado: true });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.message).toContain("This conversation has no agent — take the conversation before turning on the AI with the owner.");
    expect(state.payload).toBeNull();
  });
});

describe("AI with owner: disable", () => {
  it("removes the metadata key and restores durable silence (current state)", async () => {
    const state = mockClient(withOwner({ bot_silenced_until: null, metadata: { ai_com_dono: true } }));
    const res = await callRoute({ ligado: false });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.ai_com_dono).toBe(false);

    const payload = state.payload!;
    expect(Object.keys(payload).sort()).toEqual(["bot_silenced_until", "metadata"]);
    expect(payload.bot_silenced_until).toBe("infinity");
    // Disabling REMOVES the key: a conversation where it was never enabled has the same jsonb as before.
    expect(payload.metadata).toEqual({});
  });

  it("does not require an owner to disable (this is the exit path, not entry)", async () => {
    const state = mockClient(withOwner({ assigned_to_user_id: null, assignee_kind: null }));
    const res = await callRoute({ ligado: false });

    expect(res.status).toBe(200);
    expect(state.payload!.metadata).toEqual({ handoff_tecnico: { chamado: "T-1" } });
  });
});

describe("AI with owner: rejections (contact lock and closed conversation)", () => {
  it.each([
    ["force_human", { force_human: true, ai_opt_out: false, is_blocked: false }, "humano obrigatório"],
    ["ai_opt_out", { force_human: false, ai_opt_out: true, is_blocked: false }, "não falar com a IA"],
    ["is_blocked", { force_human: false, ai_opt_out: false, is_blocked: true }, "bloqueado"],
  ])("contact with %s: 409 and nothing is written", async (_name, contact, snippet) => {
    const state = mockClient(withOwner({ contacts: contact }));
    const res = await callRoute({ ligado: true });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.message).toContain(snippet);
    expect(state.payload).toBeNull();
  });

  it.each([
    ["closed", { status: "closed" }],
    ["archived", { status: "archived" }],
  ])("conversation %s: 409 and nothing is written", async (_name, extra) => {
    const state = mockClient(withOwner(extra));
    const res = await callRoute({ ligado: true });

    expect(res.status).toBe(409);
    expect(state.payload).toBeNull();
  });

  it("returns 404 for a missing conversation", async () => {
    mockClient(null);
    const res = await callRoute({ ligado: true });
    expect(res.status).toBe(404);
  });

  it("returns 400 for an invalid body without writing anything", async () => {
    const state = mockClient(withOwner());
    const res = await callRoute({ ligado: "sim" });

    expect(res.status).toBe(400);
    expect(state.payload).toBeNull();
  });
});

describe("AI with owner: access permissions", () => {
  it("runs requireSupportWrite FIRST and blocks writes during impersonation", async () => {
    const state = mockClient(withOwner());
    vi.mocked(requireSupportWrite).mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }) as never,
    );

    const res = await callRoute({ ligado: true });

    expect(res.status).toBe(403);
    expect(requireRole).not.toHaveBeenCalled();
    expect(state.payload).toBeNull();
  });

  it("an agent who is NOT the owner cannot enable AI on a colleague's conversation: 403, no writes", async () => {
    const state = mockClient(withOwner({ assigned_to_user_id: OTHER_USER }));
    const res = await callRoute({ ligado: true });
    const body = await res.json();

    expect(res.status).toBe(403);
    expect(body.error.code).toBe("forbidden");
    expect(state.payload).toBeNull();
  });

  it.each(["manager", "admin"])("%s can enable AI on another agent's conversation (owner stays assigned)", async (role) => {
    setSession(role);
    const state = mockClient(withOwner({ assigned_to_user_id: OTHER_USER }));
    const res = await callRoute({ ligado: true });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.dono_preservado).toBe(OTHER_USER);
    expect(state.payload!.bot_silenced_until).toBeNull();
  });

  it("an agent who is not the owner can DISABLE it (as with pause): 200", async () => {
    const state = mockClient(withOwner({ assigned_to_user_id: OTHER_USER, metadata: { ai_com_dono: true } }));
    const res = await callRoute({ ligado: false });

    expect(res.status).toBe(200);
    expect(state.payload!.bot_silenced_until).toBe("infinity");
  });

  it("a viewer cannot write (requireRole 'agent' rejects the request)", async () => {
    const state = mockClient(withOwner());
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }),
    } as unknown as Awaited<ReturnType<typeof requireRole>>);

    const res = await callRoute({ ligado: true });

    expect(res.status).toBe(403);
    expect(state.payload).toBeNull();
  });
});
