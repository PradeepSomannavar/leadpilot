import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const CONNECTION = "33333333-3333-4333-8333-333333333333";


let deleted: string[] = [];

let update: Record<string, unknown> | null = null;

let connections: Array<{ id: string; account_email: string }> = [];

function order(body?: unknown): NextRequest {
  return new NextRequest("https://crm.exemplo/api/v1/agenda/google/desconectar", {
    method: "DELETE",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deleted = [];
  update = null;
  connections = [{ id: CONNECTION, account_email: "ana@clinica.com.br" }];
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ANA } as never,
    org: { orgId: ORG } as never,
  });
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => ({
      select: () => {
        const chain = {
          eq: () => chain,
          then: (r: (v: unknown) => unknown) => r({ data: connections, error: null }),
        };
        return chain;
      },
      delete: () => {
        deleted.push(table);
        const chain = {
          eq: () => chain,
          in: () => chain,
          then: (r: (v: unknown) => unknown) => r({ error: null }),
        };
        return chain;
      },
      update: (row: Record<string, unknown>) => {
        update = row;
        const chain = {
          eq: () => chain,
          in: () => chain,
          then: (r: (v: unknown) => unknown) => r({ error: null }),
        };
        return chain;
      },
    }),
  } as never);
});

describe("DELETE /api/v1/agenda/google/desconectar", () => {
  it("erases EXTERNAL EVENTS — this is what `status` alone cannot solve", async () => {
    const { DELETE } = await import("@/app/api/v1/agenda/google/desconectar/route");
    const r = await DELETE(order());
    expect(r.status).toBe(200);
    expect(
      deleted,
      "sem apagar `calendar_external_events`, os compromissos pessoais de quem " +
        "desconectou seguem bloqueando horário para sempre — a consulta de ocupação " +
        "não filtra `status`",
    ).toContain("calendar_external_events");
  });

  it("delete the CALENDARS — otherwise cron continues iterating disconnected connection", async () => {
    const { DELETE } = await import("@/app/api/v1/agenda/google/desconectar/route");
    await DELETE(order());
    expect(deleted).toContain("calendar_connection_calendars");
  });

  it("erases the REFRESH TOKEN, not only marks the status", async () => {
    const { DELETE } = await import("@/app/api/v1/agenda/google/desconectar/route");
    await DELETE(order());
    expect(update, "a rota não atualizou a conexão").not.toBeNull();
    expect(
      update?.oauth_refresh_token_encrypted,
      "o refresh token é o que dá acesso contínuo à conta pessoal de alguém; " +
        "marcar `status` e deixar o segredo no banco é desconectar de mentira",
    ).toBeNull();
    expect(update?.status).toBe("disconnected");
  });

  it("CONTROL: the stuntman registers deletion (otherwise the three cases above are empty)", () => {
    expect(deleted).toEqual([]);
  });

  it("It doesn't say you disconnected what doesn't exist", async () => {


    connections = [];
    const { DELETE } = await import("@/app/api/v1/agenda/google/desconectar/route");
    const r = await DELETE(order());
    expect(r.status).toBe(404);
    expect(deleted, "não havia conexão e a rota apagou alguma coisa").toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("disconnecting ANOTHER person's calendar requires `manager`", async () => {
    const { DELETE } = await import("@/app/api/v1/agenda/google/desconectar/route");
    vi.mocked(requireRole)
      .mockResolvedValueOnce({ ok: true, user: { id: ANA } as never, org: { orgId: ORG } as never })
      .mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) as never });
    const r = await DELETE(order({ user_id: "44444444-4444-4444-8444-444444444444" }));
    expect(r.status).toBe(403);
    expect(deleted, "a checagem de papel falhou e a rota apagou mesmo assim").toEqual([]);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
