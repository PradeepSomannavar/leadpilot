import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/audit", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: vi.fn(async () => undefined),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const TARGET = "33333333-3333-4333-8333-333333333333";

let lastUpdate: Record<string, unknown> | null = null;
let pushApagado: { tabela: string; filtros: Array<[string, unknown]> } | null = null;

function mockAdmin(deletedSubscriptions = 0) {
  pushApagado = null;
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => ({
      delete: () => {
        const filters: Array<[string, unknown]> = [];
        pushApagado = { tabela: table, filtros: filters };
        const q = {
          eq: (c: string, v: unknown) => {
            filters.push([c, v]);
            return q;
          },
          then: (resolve: (r: unknown) => void) => resolve({ count: deletedSubscriptions, error: null }),
        };
        return q;
      },
    }),
  } as never);
}

interface MockDbOptions {
  membro: unknown;
  conversasAbertas?: Array<{ id: string; contact_id: string | null }>;
  adminCount?: number;
}

function mockDb(opts: MockDbOptions) {
  lastUpdate = null;
  const update = vi.fn((values: Record<string, unknown>) => {
    lastUpdate = values;
    return { eq: vi.fn(async () => ({ error: null })) };
  });

  vi.mocked(createClient).mockResolvedValue({
    from: (table: string) => {
      if (table === "conversations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: async () => ({ data: opts.conversasAbertas ?? [], error: null }),
              }),
            }),
          }),
        };
      }
      return {
        select: (_cols: string, headOpts?: { count?: string; head?: boolean }) => {
          if (headOpts?.head) {
            return {
              eq: () => ({
                eq: () => ({
                  is: async () => ({ count: opts.adminCount ?? 2, error: null }),
                }),
              }),
            };
          }
          return {
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: opts.membro, error: null }),
              }),
            }),
          };
        },
        update,
      };
    },
  } as never);
}

function request() {
  return new NextRequest("http://localhost/api/v1/team/x/revoke", { method: "POST" });
}
const ctx = { params: Promise.resolve({ user_id: TARGET }) };

beforeEach(() => {
  vi.clearAllMocks();
  mockAdmin();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ADMIN, idioma: "pt-BR" },
    org: { orgId: ORG, role: "admin" },
  } as never);
});

describe("revoking a member", () => {
  it("revokes the member and stamps revoked_at", async () => {
    mockDb({ membro: { id: "m1", user_id: TARGET, role: "agent", revoked_at: null } });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.user_id).toBe(TARGET);
    expect(lastUpdate).toHaveProperty("revoked_at");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "member.revoked",
        actorUserId: ADMIN,
        resourceId: "m1",
      }),
    );
  });

  it("releases and audits open conversations assigned to whoever leaves (#1562)", async () => {
    mockDb({
      membro: { id: "m1", user_id: TARGET, role: "agent", revoked_at: null },
      conversasAbertas: [
        { id: "c1", contact_id: "ct1" },
        { id: "c2", contact_id: "ct2" },
      ],
    });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    expect(res.status).toBe(200);

    // Timeline emitted for each released conversation
    expect(registrarTrocaDeComando).toHaveBeenCalledTimes(2);
    expect(registrarTrocaDeComando).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "c1",
        contactId: "ct1",
        tipo: "conversation_released",
      }),
    );
    expect(registrarTrocaDeComando).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "c2",
        contactId: "ct2",
        tipo: "conversation_released",
      }),
    );

    // Conversation release audit for each one
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.released",
        resourceId: "c1",
        metadata: { reason: "member_revoked", target_user_id: TARGET },
      }),
    );
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.released",
        resourceId: "c2",
        metadata: { reason: "member_revoked", target_user_id: TARGET },
      }),
    );

    // The revoked member's audit records how many conversations were released
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "member.revoked",
        metadata: expect.objectContaining({
          target_user_id: TARGET,
          released_conversations_count: 2,
        }),
      }),
    );
  });

  it("revoking deletes the member's push subscriptions in this organization, with audit", async () => {
    mockDb({ membro: { id: "m1", user_id: TARGET, role: "agent", revoked_at: null } });
    mockAdmin(2);
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    expect(res.status).toBe(200);
    expect(pushApagado).toEqual({
      tabela: "push_subscriptions",
      filtros: [
        ["organization_id", ORG],
        ["user_id", TARGET],
      ],
    });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "member.revoked",
        metadata: expect.objectContaining({ removed_push_subscriptions_count: 2 }),
      }),
    );
  });

  it("idempotency: an already revoked member returns immediate success without touching anything", async () => {
    mockDb({ membro: { id: "m1", user_id: TARGET, role: "agent", revoked_at: "2026-09-10T12:00:00Z" } });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.already_revoked).toBe(true);
    expect(lastUpdate).toBeNull();
    expect(registrarTrocaDeComando).not.toHaveBeenCalled();
    expect(pushApagado).toBeNull();
  });

  it("does not allow revoking yourself", async () => {
    const { POST } = await import("./route");
    const selfCtx = { params: Promise.resolve({ user_id: ADMIN }) };

    const res = await POST(request(), selfCtx);
    expect(res.status).toBe(409);
  });

  it("does not allow revoking the last admin", async () => {
    mockDb({
      membro: { id: "m1", user_id: TARGET, role: "admin", revoked_at: null },
      adminCount: 1,
    });
    const { POST } = await import("./route");

    const res = await POST(request(), ctx);
    expect(res.status).toBe(409);
  });
});
