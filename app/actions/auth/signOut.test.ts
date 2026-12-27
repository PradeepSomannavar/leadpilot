import { AuthSessionMissingError, GoTrueClient, type User } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/lib/database.types";
import type { createClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createClient>>;
type DeletedRow = Pick<Database["public"]["Tables"]["push_subscriptions"]["Row"], "organization_id">;
type DeleteResponse = { data: DeletedRow[] | null; error: { message: string } | null };

const order: string[] = [];
const m = vi.hoisted(() => ({
  audit: vi.fn(),
  auditForOrganizations: vi.fn(),
  warn: vi.fn(),
  redirect: vi.fn(),
  deleteCookie: vi.fn(),
  filtros: [] as Array<[string, unknown]>,
  resposta: { data: [], error: null } as { data: unknown; error: { message: string } | null },
  signOut: vi.fn<ServerClient["auth"]["signOut"]>(),
  getUser: vi.fn<ServerClient["auth"]["getUser"]>(),
}));
const { signOut, getUser } = m;

const ana: User = {
  id: "u-ana",
  app_metadata: {},
  user_metadata: {},
  aud: "authenticated",
  created_at: "2026-10-20T00:00:00.000Z",
};

vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-request-id": "req-1" }),
  cookies: async () => ({ delete: m.deleteCookie }),
}));
vi.mock("@/lib/audit", () => ({ audit: m.audit, auditForOrganizations: m.auditForOrganizations }));
vi.mock("@/lib/logger", () => ({ logger: { warn: m.warn } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: m.getUser, signOut: m.signOut } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      m.filtros.push(["tabela", table]);
      const q = {
        delete: () => q,
        eq: (column: string, value: unknown) => {
          m.filtros.push([column, value]);
          return q;
        },
        select: async () => {
          order.push("apagou");
          return m.resposta;
        },
      };
      return q;
    },
  }),
}));

import { signOut as sair } from "./signOut";

function responderDelete(r: DeleteResponse): void {
  m.resposta = r;
}

beforeEach(() => {
  order.length = 0;
  m.filtros.length = 0;
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: ana }, error: null });
  signOut.mockImplementation(async () => {
    order.push("signOut");
    return { error: null };
  });
  responderDelete({ data: [], error: null });
});

describe("signOut (Log out)", () => {
  it("premise: in the installed auth-js version, signOut() with no scope is global", () => {
    // If the default becomes `local`, "Log out" keeps other devices signed in.
    // Deleting their subscriptions would then be too broad; revisit the fix.
    expect(GoTrueClient.prototype.signOut.toString()).toMatch(/scope:\s*["']global["']/);
  });

  it("deletes ALL user subscriptions before signing out without changing the scope", async () => {
    responderDelete({
      data: [{ organization_id: "org-a" }, { organization_id: "org-b" }, { organization_id: "org-a" }],
      error: null,
    });
    await sair();
    expect(order).toEqual(["apagou", "signOut"]);
    // Only `user_id`: filtering by endpoint would restrict this to the device that signed out.
    expect(m.filtros).toEqual([
      ["tabela", "push_subscriptions"],
      ["user_id", "u-ana"],
    ]);
    expect(signOut).toHaveBeenCalledWith();
    expect(m.auditForOrganizations).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "notification_prefs.push_subscription_removed",
        actorUserId: "u-ana",
        requestId: "req-1",
        metadata: { channel: "web_push", escopo: "todos_os_aparelhos", removidas: 3 },
      }),
      ["org-a", "org-b"],
    );
    expect(m.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.logout", metadata: { scope: "global" } }),
    );
  });

  it("logs a deletion failure and still signs out", async () => {
    responderDelete({ data: null, error: { message: "fora" } });
    await sair();
    expect(m.warn).toHaveBeenCalledWith("push_subscriptions_signout_global_failed", expect.anything());
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(m.redirect).toHaveBeenCalledWith("/login");
  });

  it("without a session, deletes nothing and redirects to login", async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    await sair();
    expect(m.filtros).toEqual([]);
    expect(m.redirect).toHaveBeenCalledWith("/login");
  });
});
