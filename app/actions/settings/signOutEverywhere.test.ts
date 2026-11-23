import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const m = vi.hoisted(() => ({
  audit: vi.fn(),
  auditForOrganizations: vi.fn(),
  signOut: vi.fn(),
  warn: vi.fn(),
  redirect: vi.fn(),
  esquecer: vi.fn(),
  filtros: [] as Array<[string, unknown]>,
  resposta: { data: [] as unknown, error: null as { message: string } | null },
}));

vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-request-id": "req-1" }) }));
vi.mock("@/lib/audit", () => ({ audit: m.audit, auditForOrganizations: m.auditForOrganizations }));
vi.mock("@/lib/logger", () => ({ logger: { warn: m.warn } }));
vi.mock("@/lib/auth/dispositivo-confiavel", () => ({ esquecerDispositivosConfiaveis: m.esquecer }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u-ana" } } }),
      signOut: m.signOut,
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      m.filtros.push(["tabela", table]);
      const q = {
        delete: () => q,
        eq: (c: string, v: unknown) => {
          m.filtros.push([c, v]);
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

import { signOutEverywhere } from "./signOutEverywhere";

beforeEach(() => {
  order.length = 0;
  m.filtros.length = 0;
  vi.clearAllMocks();
  m.signOut.mockImplementation(async () => {
    order.push("signOut");
    return { error: null };
  });
  m.resposta = { data: [], error: null };
  m.esquecer.mockImplementation(async () => {
    order.push("esqueceu");
  });
});

describe("signOutEverywhere", () => {
  it("deletes the person's subscriptions BEFORE ending sessions and audits per organization", async () => {
    m.resposta = {
      data: [{ organization_id: "org-a" }, { organization_id: "org-b" }, { organization_id: "org-a" }],
      error: null,
    };
    await signOutEverywhere();
    expect(order).toEqual(["apagou", "esqueceu", "signOut"]);
    expect(m.esquecer).toHaveBeenCalledWith("u-ana");
    expect(m.filtros).toEqual([
      ["tabela", "push_subscriptions"],
      ["user_id", "u-ana"],
    ]);
    expect(m.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(m.auditForOrganizations).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "notification_prefs.push_subscription_removed",
        actorUserId: "u-ana",
        resourceType: "push_subscription",
        metadata: { channel: "web_push", escopo: "todos_os_aparelhos", removidas: 3 },
      }),
      ["org-a", "org-b"],
    );
  });

  it("nothing to delete → no push audit", async () => {
    await signOutEverywhere();
    expect(m.auditForOrganizations).not.toHaveBeenCalled();
    expect(m.signOut).toHaveBeenCalledTimes(1);
  });

  it("delete failure → logs it and still signs out", async () => {
    m.resposta = { data: null, error: { message: "fora" } };
    await signOutEverywhere();
    expect(m.warn).toHaveBeenCalledWith("push_subscriptions_signout_global_failed", expect.anything());
    expect(m.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "auth.logout" }));
    expect(m.redirect).toHaveBeenCalledWith("/login");
  });

  it("failure forgetting trusted devices → logs it and still signs out", async () => {
    m.esquecer.mockRejectedValue(new Error("fora"));
    await signOutEverywhere();
    expect(m.warn).toHaveBeenCalledWith("dispositivos_confiaveis_signout_global_failed", expect.anything());
    expect(m.signOut).toHaveBeenCalledWith({ scope: "global" });
    expect(m.redirect).toHaveBeenCalledWith("/login");
  });
});
