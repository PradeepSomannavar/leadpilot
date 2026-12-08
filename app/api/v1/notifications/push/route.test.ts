import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({
  removidas: [] as Array<{ organization_id: string }>,
  filtros: [] as Array<[string, unknown]>,
  audit: vi.fn(),
  upsert: vi.fn(async () => ({ error: null })),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "u-ana", idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  })),
}));
vi.mock("@/lib/audit", () => ({ audit: state.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const q = {
        delete: () => q,
        eq: (c: string, v: unknown) => {
          state.filtros.push([c, v]);
          return q;
        },
        select: async () => ({ data: state.removidas, error: null }),
        upsert: state.upsert,
      };
      return q;
    },
  }),
}));

const lockScreen = vi.hoisted(() => ({ ler: vi.fn(async () => ({ modo: "nome", idioma: "pt-BR" })) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ admin: true }) }));
vi.mock("@/lib/notifications/tela-bloqueada", () => ({ readLockScreen: lockScreen.ler }));
vi.mock("@/lib/notifications/vapid", () => ({ isVapidReady: () => true, publicVapidKey: () => "pub" }));

import { DELETE, GET, PUT } from "./route";

function makeRequest(requestBody: unknown) {
  return new NextRequest("http://localhost/api/v1/notifications/push", {
    method: "DELETE",
    body: JSON.stringify(requestBody),
  });
}

beforeEach(() => {
  state.removidas = [];
  state.filtros = [];
  state.audit.mockReset();
  state.upsert.mockClear();
});

function subscription(endpoint: string, extra: Record<string, unknown> = {}) {
  return new NextRequest("http://localhost/api/v1/notifications/push", {
    method: "PUT",
    body: JSON.stringify({ endpoint, keys: { p256dh: "k", auth: "a" }, ...extra }),
  });
}

const saved = () => (state.upsert.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0];

describe("PUT push subscription", () => {
  it("stores notification types muted on the device without duplicates", async () => {
    const res = await PUT(
      subscription("https://web.push.apple.com/abc", { tipos_calados: ["message", "handoff", "message"] }),
    );
    expect(res.status).toBe(200);
    expect(saved().tipos_calados).toEqual(["message", "handoff"]);
    expect(saved().organization_id).toBe(ORG);
  });

  it("stores an empty list for an older browser that omits the field so it receives everything", async () => {
    await PUT(subscription("https://fcm.googleapis.com/fcm/send/abc"));
    expect(saved().tipos_calados).toEqual([]);
  });

  it("returns 422 for an unknown notification type without writing", async () => {
    const res = await PUT(subscription("https://fcm.googleapis.com/fcm/send/abc", { tipos_calados: ["tudo"] }));
    expect(res.status).toBe(422);
    expect(state.upsert).not.toHaveBeenCalled();
  });

  it("stores a recognized service", async () => {
    const res = await PUT(subscription("https://fcm.googleapis.com/fcm/send/abc"));
    expect(res.status).toBe(200);
    expect(state.upsert).toHaveBeenCalledTimes(1);
  });

  it("returns 422 for an unknown service without writing", async () => {
    const res = await PUT(subscription("https://fcm.googleapis.com.evil.tld/fcm/send/abc"));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("validation_failed");
    expect(state.upsert).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v1/notifications/push", () => {
  it("removed subscription → 200 and an audit entry for the row's organization", async () => {
    state.removidas = [{ organization_id: ORG }];
    const res = await DELETE(makeRequest({ endpoint: "https://push/1" }));
    expect(res.status).toBe(200);
    expect(state.filtros).toEqual([
      ["endpoint", "https://push/1"],
      ["user_id", "u-ana"],
    ]);
    expect(state.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "notification_prefs.push_subscription_removed",
        actorUserId: "u-ana",
        organizationId: ORG,
        resourceType: "push_subscription",
        metadata: { channel: "web_push", escopo: "aparelho" },
      }),
    );
  });

  it("nothing removed → 200 without an audit entry", async () => {
    const res = await DELETE(makeRequest({ endpoint: "https://push/1" }));
    expect(res.status).toBe(200);
    expect(state.audit).not.toHaveBeenCalled();
  });

  it("invalid body → 422 without touching the database", async () => {
    const res = await DELETE(makeRequest({ endpoint: "nao-e-url" }));
    expect(res.status).toBe(422);
    expect(state.filtros).toEqual([]);
  });
});

describe("GET /api/v1/notifications/push", () => {
  // The open app's tray applies the same option as the server-side pipeline.
  it("returns the active organization's lock-screen option", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { conteudo: string } };
    expect(json.data.conteudo).toBe("nome");
    expect(lockScreen.ler).toHaveBeenCalledWith({ admin: true }, ORG);
  });
});
